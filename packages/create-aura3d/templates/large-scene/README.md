# Aura3D Large Scene

A starting point for scenes with many repeated objects: trees and rocks
scattered over a meadow, drawn with instancing so each prop type is one
instanced draw instead of hundreds of separate nodes.

## What it does out of the box

- Scatters 42 Kenney Mini Forest trees (`assets.tree`) and 24 rocks
  (`assets.rocks`, both CC0-1.0) with `instances.model(...)`. The transforms
  are generated deterministically, so every load and capture has the same
  layout.
- Lays a meadow ground with `primitives.plane` and `material.pbr`.
- Lights the scene with the `outdoor-day` look, fog reduced with
  `fogDensityScale: 0.15`.
- Uses a high `camera.orbit(...)` plus `interactions.orbit` so you can read
  the layout.
- Publishes `window.__AURA3D_LARGE_SCENE__` with the look and instance counts.

## Run it

```bash
npm install
npm run dev            # Vite dev server on 127.0.0.1
npm run build          # typecheck + vite build into dist/
npx @aura3d/cli@latest check-deploy --dist dist
```

`npm run test` prints a note that browser specs run on a remote runner, then
runs the typecheck. `npm run test:browser` runs the Playwright specs
(`tests/route-health.spec.ts`, `tests/screenshot.spec.ts`) on a machine or CI
runner with a GPU browser.

## Engine APIs used

`createAuraApp`, `scene`, `instances.model`, `looks.preset`,
`looks.describe`, `camera.orbit`, `interactions.orbit`, `primitives.plane`,
`material.pbr`.

## Change first

1. Change the counts and scatter rules in `treeTransforms` and
   `rockTransforms`, then check the cost with the diagnostics overlay:
   `createAuraApp("#app", { diagnostics: { overlay: true }, scene: ... })`.
2. Swap the props for your own:

   ```bash
   npx @aura3d/cli@latest assets resolve "pine tree low poly" --name tree
   ```

3. For terrain under the props, see the `starter-outdoor` template
   (heightfield mesh through `geometry.custom`).
4. For draw-call and bundle budgets, distance LOD and KTX2 textures, follow
   the `aura3d-performance` skill.

## Porting from three.js

This template was named `three-compat-large-scene`; the old name still
scaffolds it with a deprecation warning. `InstancedMesh` code maps to
`instances.*`; run `npx @aura3d/cli@latest migrate three "src/**/*.ts"
--report` for a rewrite report.

Agent skills written into this project: `aura3d-threejs-migration` and
`aura3d-performance`, plus the core set (`aura3d-core`,
`aura3d-art-direction`, `aura3d-assets`, `aura3d-scene-authoring`,
`aura3d-evidence-review`).

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
