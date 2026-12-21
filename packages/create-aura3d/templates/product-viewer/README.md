# Aura3D Product Viewer

A product page or configurator starting point: one typed GLB product on a
plinth in a studio, with orbit control and an autoframed camera. It is the
default `create-aura3d` template and imports only from `@aura3d/engine`.

## What it does out of the box

- Renders the bundled product fixture (`assets.product`, a small speaker
  cabinet GLB) on a plinth and deck floor built from `primitives.box` and
  `primitives.plane` with `material.pbr` surfaces.
- Lights the scene with the `product-studio` look: studio HDRI, key light with
  shadows, neutral backdrop and grade, applied as one `looks.preset(...)` node.
- Frames the product with `camera.frameAsset(assets.product, ...)`, which
  places the orbit camera from the asset's bounds. The route-health spec checks
  that the published framing band is 45-70% of frame height.
- Orbit drag (`interactions.orbit`) is the only pointer control. There is no
  physics, navigation or editor code.
- Publishes `window.__AURA3D_PRODUCT_VIEWER__` (look id, camera, product asset)
  and `document.body.dataset.aura3dReady` for the browser specs.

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

`createAuraApp`, `scene`, `model`, `looks.preset`, `looks.describe`,
`camera.frameAsset`, `interactions.orbit`, `primitives.box`,
`primitives.plane`, `material.pbr`, and `app.ready()` / `app.diagnostics()`
for readiness evidence.

## Change first

1. Bring your own product. Admit a local file, or resolve an open catalogue
   model, then keep using `model(assets.product)`:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/product.glb --name product
   npx @aura3d/cli@latest assets resolve "leather office chair" --name product
   ```

   Never hand-write asset URLs; the CLI regenerates `src/aura-assets.ts`.
2. Tune the framing in `camera.frameAsset(...)`: `padding`, `azimuth`,
   `elevation` and `fov`.
3. Restyle the plinth and deck by changing `plinthMaterial` and
   `deckMaterial`, or swap `LOOK_ID` for another look such as
   `character-showcase` or `interior-neutral`.
4. Before calling the scene done, run the look-dev loop:
   `npx @aura3d/cli@latest look capture`, then judge the shots.

Agent skills written into this project: `aura3d-materials-environments` and
`aura3d-retexture`, on top of the core set (`aura3d-core`,
`aura3d-art-direction`, `aura3d-assets`, `aura3d-scene-authoring`,
`aura3d-evidence-review`).

## Links

- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
