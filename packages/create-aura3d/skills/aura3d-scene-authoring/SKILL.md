---
name: aura3d-scene-authoring
description: Turns a scene prompt into editable `@aura3d/engine` source by picking a scene kit or prompt plan, mounting it, and repairing weak screenshots with the look-dev loop. Use when writing a scene or route from a prompt, choosing among `sceneKits.*`, `prefabs.*`, or `primitives.*`, or using `definePromptPlan` or `promptPlanToScene`.
when-to-use: Turning a scene prompt into editable engine source with a scene kit or prompt plan.
compatibility: [real-gpu]
related-skills: [aura3d-art-direction, aura3d-assets, aura3d-materials-environments]
---

# Aura3D scene authoring

You turn prompt intent into maintainable TypeScript that calls public Aura3D
APIs. There is no hidden scene generator. Every scene gets a look — the preset
that supplies environment light, key shadow, fog, background and grade. Shared
rules (claim labels, forbidden patterns, typed assets, benchmark mode) are in
[boundaries](../aura3d-core/references/boundaries.md).

Start from [threejs-to-aura3d.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md) (if you would write
X in three.js, write Y) and, with no admitted model, a procedural recipe from
[recipes.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md) (recipes 8 to 15).
No model admitted: compose `primitives.*`, `geometry.define`, `instances.*`,
`group` joints, `material.*` and `environments.neutral` under a look, and say
the route is procedural.

## Look target

Read the genre recipe row in `../aura3d-art-direction/references/look-recipes.md`,
pick the look id, and carry it through the plan and the code. A scene without a
look renders flat on a void.

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and use only the commands it prints.
2. Read `src/aura-assets.ts` and `aura.assets.json`. Every subject model comes
   from a generated key. If the prompt names a real object and no key exists,
   load `aura3d-assets` first.
3. Read the installed `@aura3d/engine` type declarations before naming an
   export. The prompt-plan enums are narrow: `sceneType` is `product-viewer`,
   `cinematic-scene`, `mini-game`, or `material-studio`.
4. Decide the mode. Benchmark mode: if `aura3d look capture` is available,
   run the look-dev loop; otherwise copy the smallest matching recipe, run
   `npm install && npm run build`, return the runner-owned run command, stop,
   and label the result `prototype`.

## Procedure

1. Restate the prompt as scene intent: subject, scene family, camera, lighting,
   effects, interaction, and what a screenshot must visibly show. When matching
   a concept image or blueprint, call `@aura3d/mcp` `reference_grid` first to
   lock X/Y/Z metric proportions and silhouette bounds before coding geometry;
   for externally clocked previews follow [stage timing](../aura3d-core/references/pitfalls.md#host-clocked-previews-with-definestage).
2. Pick the starting point in order: a template, a scene kit, `prefabs.*`
   (including pure-code editable `prefabs.articulated` rigs), world/render
   builders (`world.pcg` biome/spline DAGs + SDF road/river exclusions, `world.tree`
   botanical alpha-cutout canopies & dappled shadows, `material.hexTile`,
   `looks.preset("sunfall-cinema" | "after-rain-*")`, `world.clouds`, `world.city`, `shadows.vsm`,
   `renderer.virtualGeometry`, `studio` live LookDev/code-sync), or multi-part
   multi-material procedural `@aura3d/engine` models (`primitives.extrude`,
   `primitives.lathe`, `primitives.tube`, `primitives.roundedBox`, `geometry.define`,
   `geometry.merge`, `geometry.multiMaterial`) rather than 1-box placeholders or clay.

   | Prompt family | Start from | Screenshot must show |
   | --- | --- | --- |
   | Physics playground | `sceneKits.physicsPlayground` | falling cubes, settled pile, ramp, contact cues, reset |
   | Sand, snow, mud or water | `physics.mpm`, `physics.fluidSurface` (`prototype`); limits in [pitfalls](../aura3d-core/references/pitfalls.md) | material piling up and reacting to a moving body |
   | Particle fountain | `sceneKits.particleFountain` | dense upward flow, nozzle, splash, a real emission-rate control |
   | Solar system | `sceneKits.solarSystem` | sun glow, six attached planet labels, orbit paths, stars |
   | Neon tunnel | `sceneKits.neonTunnel` | inside-tube view, receding rings, rails, controlled bloom |
   | Data visualization | `sceneKits.dataViz` | bars, axes, ticks, title, legend, selected value |
   | Mini golf | `sceneKits.miniGolf` | ball, cup, aim and power, score, obstacle, boundaries |
   | Material lab | `sceneKits.materialLab` | material classes distinct in pixels, not labels |
   | City block | `sceneKits.cityBlock` | buildings, lit windows, streets, a real day/night state |
   | Humanoid walk | `sceneKits.humanoidWalk` | one connected humanoid, planted feet, path |
   | Product viewer | `sceneKits.productViewer` | typed model on plinth, contact shadow, softboxes |

3. Kit path: mount the kit once and keep its diagnostics.

   ```ts
   import { createAuraApp, sceneKits } from "@aura3d/engine";
   import { assets } from "./aura-assets";

   const kit = sceneKits.productViewer(assets.product);
   createAuraApp("#app", kit.toAppOptions());
   console.log(kit.diagnostics, kit.evidence);
   ```

4. Plan path, when the prompt is product intent rather than a kit family:

   ```ts
   import { createAuraApp, definePromptPlan, promptPlanToScene } from "@aura3d/engine";
   import { assets } from "./aura-assets";

   const plan = definePromptPlan({
     sceneType: "product-viewer",
     subject: { asset: assets.product },
     camera: { preset: "product-orbit" },
     lighting: { preset: "studio-softbox" },
     interaction: "orbit",
     acceptanceCriteria: ["product is centered and recognizable"]
   } as const);

   createAuraApp("#app", { scene: promptPlanToScene(plan), diagnostics: { overlay: true } });
   ```

   For a compiled plan with repair hints use `compilePromptPlanV2`; do not use
   the older `compilePromptPlan` in new code.
5. Judge the first frame, not the build. Repair from `kit.diagnostics`, the
   console warnings and `aura3d look lint` output; each warning names its cause.
   `prefabs.*` return node arrays, so mount them with `scene().addMany(...)`.
6. Controls go through `ui.*` helpers and must change rendered pixels; CSS and
   DOM are UI only and never stand in for particles, bloom, trails, labels, or
   renderer output.
7. Mount one app per route. Never dispose and recreate the app inside a frame
   loop to animate values.
8. Normal mode only: collect `collectAuraSceneEvidence(scene)` (import it from
   `@aura3d/engine/devtools`) or the kit evidence, run `npm run build`, and hand screenshots and route health to
   `aura3d-evidence-review`. The template `npm run test` gate runs Playwright;
   run it in CI or on a remote runner, not on the local machine.
9. Weak screenshot: fix the single biggest issue (tighter framing with
   `camera.auto({ subject, fill })` rather than a hand-placed camera, foreground
   and background structure, key/fill/rim contrast, visible state) or switch
   back to the matching kit before changing any label or claim.

## Look-dev loop

`@aura3d/mcp` proportion-locked loop: `reference_grid` (metric silhouette & framing) → `compare_takes` (multi-take contact sheet, lighting & grade deltas across `camera.takes`) + `screenshot_compare` (pixel-diff & clipping regression), or `aura3d look capture` → judge against `quality-bar.md` → `aura3d look lint` → one change per round (lint first, then weakest category). Full spec: `aura3d-art-direction`.

## Stop and report

- The subject is a named real object with no typed asset key: load
  `aura3d-assets` for a clean GLB, or sculpt a multi-part, multi-material
  procedural `@aura3d/engine` assembly (`geometry.define`, `geometry.multiMaterial`).
- A single unchamfered box/cone/sphere placeholder stands in for the primary
  subject: stop and label it `prototype`.
- An effect, PBR, skinning, WebGPU, or postprocess claim has no pixel evidence
  from a route importing only `@aura3d/engine`: drop the claim or label it
  `prototype`.
- `npm run build` fails on an export you guessed: remove it and re-read the
  type declarations. Do not add casts to force it through.
- Benchmark mode: stop after the build and report the runner-owned command.

## References

- [Shared boundaries](../aura3d-core/references/boundaries.md)
- [Recipes](https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md) (complete compiled scenes for the common tasks: copy one, then adapt; read this before opening any `dist/` file)
- [Agent quickstart](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-quickstart.md) (zero to a rendering scene, mistakes agents make)
- [Build playbook](https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-playbook.md) (games and assets)
- [Prompt to 3D workflow](https://github.com/auraoneai/aura3d/blob/main/docs/agents/prompt-to-3d-workflow.md)
- [Benchmark recipes](https://github.com/auraoneai/aura3d/blob/main/docs/agents/benchmark-recipes.md)
- [Agent guide llms.txt](https://github.com/auraoneai/aura3d/blob/main/llms.txt)
- [Prompt recipes](https://auraone.ai/aura3d/docs/prompt-recipes)
- [Look recipes](../aura3d-art-direction/references/look-recipes.md)
- [Look by scene family](references/look-by-family.md)
