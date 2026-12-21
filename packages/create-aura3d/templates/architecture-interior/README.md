# Aura3D Architecture Interior

An interior walkthrough starting point: a textured room kit you orbit into,
lit by a warm interior look. Use it for architectural, real-estate or
room-scale scenes.

The composition follows the three.js example `webgl_lights_rectarealight` (a
room lit by area light). It is a composition reference only, not a parity
claim.

## What it does out of the box

- Renders the Kenney **Modular Dungeon Kit** small room (`assets.room`,
  CC0-1.0) sized with `targetMaxDimension: 4.2` so the room reads at room
  scale instead of the default model fit.
- Adds an apron floor with `primitives.plane` and `material.fabric`.
- Lights the scene with the `interior-warm` look: warm key, interior fog and a
  warm grade.
- Uses `camera.orbit(...)` aimed into the room plus `interactions.orbit` for
  drag control.
- Publishes `window.__AURA3D_ARCHITECTURE_INTERIOR__` with the look and hero
  asset provenance.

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
`looks.preset`, `looks.describe`, `camera.orbit`, `interactions.orbit`,
`primitives.plane`, `material.fabric`.

## Change first

1. Replace the room with your own building or room GLB and set
   `targetMaxDimension` to its real largest side in metres:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/apartment.glb --name room
   ```

2. Try `interior-neutral` or `interior-industrial` as `LOOK_ID`.
3. Move the `camera.orbit` `target` and `distance` to frame the part of the
   room you want to show first.
4. For a furnished room built from primitives and named surface materials
   with a real lamp light, start from the `starter-interior` template instead.

## Porting from three.js

This template was named `three-compat-architecture-interior`; the old name
still scaffolds it with a deprecation warning. To port existing three.js code:

```bash
npx @aura3d/cli@latest migrate three "src/**/*.ts" --report
```

Agent skills written into this project: `aura3d-threejs-migration` and
`aura3d-materials-environments`, plus the core set (`aura3d-core`,
`aura3d-art-direction`, `aura3d-assets`, `aura3d-scene-authoring`,
`aura3d-evidence-review`).

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
