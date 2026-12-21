# Aura3D Product Viewer Starter

A small, GPU-verified product viewer: a typed GLB on a slow turntable in a
dark softbox studio. It is one of the five starter scenes that show the
default Aura3D shape: a look preset first, then the subject, then the camera,
then per-frame updates.

## What it does out of the box

- Renders a sports car (`assets.car`, CC-BY-4.0, JUFF via Objaverse) sized to
  `PRODUCT_LENGTH` metres with `targetMaxDimension`, on a metal turntable
  (`primitives.cylinder`) over a large studio floor (`primitives.plane`).
- Lights it with the `product-studio` look plus overrides: a dark
  `background`, trimmed `exposureEv`, a cool `rim` light and a `grade`, so
  glossy paint and chrome do not wash out. `looks.appOptions(...)` is spread
  into the app options.
- Places the orbit camera with `camera.frame(product, { fill: 0.5, ... })`
  from the model bounds and the real window aspect, and re-solves it on resize
  with `camera.framePose(...)` and `app.camera?.setPose(...)`.
- Spins the product and turntable in `app.onFrame`; orbit drag
  (`interactions.orbit`) still works on top.
- Publishes `window.__AURA3D_STARTER__` with the look, asset and framing.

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

`createAuraApp`, `scene`, `model` (with `targetMaxDimension`, `.runtime`),
`looks.preset` (with overrides), `looks.appOptions`, `looks.describe`,
`camera.frame`, `camera.framePose`, `interactions.orbit`,
`primitives.plane`, `primitives.cylinder`, `material.pbr`, `app.onFrame`,
`app.nodes.require`.

## Change first

1. Swap the product and keep everything else; the camera reframes itself:

   ```bash
   npx @aura3d/cli@latest assets resolve "espresso machine" --name car
   ```

   Or use a new key and rename `assets.car` in `src/main.ts`.
2. Set `PRODUCT_LENGTH` to the product's real longest side in metres.
3. Change `fill`, `azimuth` and `elevation` in `framing()`, or the turntable
   speed in `onFrame`.
4. Keep the look overrides: the dark backdrop and trimmed exposure are what
   keep paint and metal readable.

Agent skills written into this project: `aura3d-scene-authoring`,
`aura3d-materials-environments` and `aura3d-assets`, plus the core set.

## Links

- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site and docs: https://aura3d.auraone.ai/
