# Aura3D Interior Scene Starter

A small, GPU-verified interior: a furnished living room with a real lamp
light. It is one of the five starter scenes that show the default Aura3D
shape: a look preset first, then the subject, then the camera, then per-frame
updates. No GLB is loaded; everything is primitives and named surface
materials.

## What it does out of the box

- Builds the room (floor, walls, ceiling, a back wall with a window opening
  and glass pane) from `primitives.plane` and `primitives.box`.
- Builds the furniture (sofa, coffee table, floor lamp, bookshelf, potted
  plant) from `primitives.roundedBox`, `primitives.cylinder` and
  `primitives.box` in `group(...)`s, using the named surface materials
  `material.fabric`, `material.lacquer`, `material.brushedMetal`,
  `material.ceramic`, `material.felt` and `material.glass`.
- Draws the books with one `instances.box` call (per-instance colours) and
  the plant's leaves with `instances.sphere`.
- Adds a practical light: `lights.point({ name: "lamp light", ..., shadow:
  true })` inside the lamp shade.
- Lights the room with the `interior-warm` look, with exposure, fog and grade
  overrides.
- Uses `camera.orbit(...)`, widening the vertical field of view on portrait
  windows so the 16:9 framing holds, plus `interactions.orbit`.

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

`createAuraApp`, `scene`, `group`, `lights.point`, `instances.box`,
`instances.sphere`, `looks.preset`, `looks.appOptions`, `looks.describe`,
`camera.orbit`, `interactions.orbit`, `primitives.plane`, `primitives.box`,
`primitives.roundedBox`, `primitives.cylinder`, `material.pbr`,
`material.fabric`, `material.lacquer`, `material.brushedMetal`,
`material.ceramic`, `material.felt`, `material.glass`, `material.emissive`.

## Change first

1. Move or restyle the furniture; keep the look, the lamp light and the
   camera.
2. Replace a primitive piece with a real prop:

   ```bash
   npx @aura3d/cli@latest assets resolve "mid-century armchair" --name armchair
   ```

   then add `model(assets.armchair)` to the scene.
3. Try `interior-neutral` or `interior-industrial` as the look.

Agent skills written into this project: `aura3d-scene-authoring` and
`aura3d-materials-environments`, plus the core set.

## Links

- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site and docs: https://aura3d.auraone.ai/
