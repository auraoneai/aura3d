# Aura3D Custom Scene

A blank-ish starting point for your own route, and the landing place for
three.js ports. It shows the classic hand-rolled three.js starter (a ground
plane and a lit mesh) rebuilt with `@aura3d/engine`: a typed GLB hero, a look
for light, sky and grade, and no manual renderer, scene graph or render loop.

## What it does out of the box

- Renders the Kenney Pirate Kit ship (`assets.ship`, CC0-1.0) at a 7 m size
  with `targetMaxDimension: 7` on a harbour water plane (`primitives.plane`,
  `material.pbr`).
- Lights the scene with the `outdoor-day` look, with fog turned down through
  `looks.preset("outdoor-day", { fogDensityScale: 0.15 })`.
- Frames the ship with `camera.auto({ subject: "migrated ship mesh", fill:
  0.9 })`, so there are no hand-placed camera numbers.
- Orbit drag via `interactions.orbit`.
- Publishes `window.__AURA3D_CUSTOM_THREEJS_MIGRATION__` with the look and
  hero asset.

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

`createAuraApp`, `scene`, `model` (with `targetMaxDimension`),
`looks.preset` (with overrides), `looks.describe`, `camera.auto`,
`interactions.orbit`, `primitives.plane`, `material.pbr`.

## Change first

1. Replace the subject. Admit a model and point `camera.auto` at its name:

   ```bash
   npx @aura3d/cli@latest assets resolve "lighthouse" --name ship
   ```

2. Pick the look that matches your scene, e.g. `golden-hour`, `overcast`,
   `night-city` or `interior-neutral`.
3. Add your own nodes to the `scene()` chain: more `model(assets.x)` calls,
   `primitives.*` for layout, `effects.*` for post-processing.

## Porting from three.js

This template was named `three-compat-custom-threejs-migration`; the old name
still scaffolds it with a deprecation warning. Copy your three.js source into
`src/`, run the codemod, then finish the manual rewrites it reports:

```bash
npx @aura3d/cli@latest migrate three "src/**/*.ts" --report
npx @aura3d/cli@latest migrate three "src/**/*.ts" --write
```

Follow the `aura3d-threejs-migration` skill and record each manual rewrite in
the migration notes. Agent skills written into this project:
`aura3d-threejs-migration`, plus the core set (`aura3d-core`,
`aura3d-art-direction`, `aura3d-assets`, `aura3d-scene-authoring`,
`aura3d-evidence-review`).

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
