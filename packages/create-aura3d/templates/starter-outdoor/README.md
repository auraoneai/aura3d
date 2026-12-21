# Aura3D Outdoor Scene Starter

A small, GPU-verified outdoor scene: a valley with a lake at golden hour. It
is one of the five starter scenes that show the default Aura3D shape: a look
preset first, then the subject, then the camera, then per-frame updates.

## What it does out of the box

- Generates a heightfield terrain in TypeScript (`height()` for the shape,
  `shade()` for per-vertex colour by height: shore sand, two greens, dry
  grass, rock) and renders it with `geometry.custom(geometry.define({
  positions, normals, colors, indices, bounds }))`.
- Adds a glossy lake as a `primitives.plane` with a translucent
  `material.pbr`.
- Scatters 110 trees (`assets.tree`) and 28 rocks (`assets.rocks`, Kenney
  Mini Forest, CC0) with `instances.model(...)` on dry, gentle ground using a
  seeded random, so the layout is the same on every load.
- Lights the scene with the `golden-hour` look, overriding the sun angle,
  exposure and grade, and keeping `fogDensityScale` low for a valley this
  size.
- Uses `camera.orbit(...)` plus `interactions.orbit`.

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
runner with a GPU browser. Label this route `starter` until a judged capture
supports a stronger claim.

## Engine APIs used

`createAuraApp`, `scene`, `geometry.custom`, `geometry.define`,
`instances.model`, `looks.preset` (with `sun`, `exposureEv`,
`fogDensityScale`, `grade` overrides), `looks.appOptions`, `looks.describe`,
`camera.orbit`, `interactions.orbit`, `primitives.plane`, `material.pbr`, and
the `AuraTransformSpec` type.

## Change first

1. Edit `height()` and the `shade()` palette to reshape the land.
2. Change the scatter rules and counts for trees and rocks, or swap the props:

   ```bash
   npx @aura3d/cli@latest assets resolve "birch tree" --name tree
   ```

3. Move the sun with `sun: { elevationDeg, azimuthDeg }`, or try the
   `outdoor-day`, `overcast` or `alpine-snow` looks.
4. Keep `fogDensityScale` low at this scale: the look's fog is tuned for long
   views and turns a small valley into haze.

Agent skills written into this project: `aura3d-scene-authoring`,
`aura3d-materials-environments` and `aura3d-performance`, plus the core set.

## Links

- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site and docs: https://aura3d.auraone.ai/
