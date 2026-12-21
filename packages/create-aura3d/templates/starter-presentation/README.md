# Aura3D Animated Presentation Starter

A small, GPU-verified animated presentation: a 15-second looping keynote in
three beats on one dark stage. It is one of the five starter scenes that show
the default Aura3D shape: a look preset first, then the subject, then the
camera, then per-frame updates. No GLB is loaded.

## What it does out of the box

- Beat 1 (0-5 s): a `text3D` headline and subtitle rise into place, centred
  from their laid-out width, while the camera dollies in.
- Beat 2 (5-10 s): a chrome sculpture (`primitives.torusKnot` with
  `material.chrome`) spins on a glowing plinth while the camera arcs around
  it.
- Beat 3 (10-15 s): five bars (heights from `BARS`) grow from the floor while
  the camera pulls back.
- One clock in `app.onFrame` drives every beat through small easing helpers,
  moving nodes with `app.nodes.require(id).setPosition/setRotation/setScale`.
- `?t=7.5` in the URL freezes the clock at 7.5 s for captures and reviews; a
  missing or malformed value is ignored.
- Lights the stage with the `night-city` look (dark sky, reflections, haze,
  bloom) with exposure, fog and background overrides; the camera starts from
  `camera.perspective(...)`.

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

`createAuraApp`, `scene`, `text3D`, `looks.preset`, `looks.appOptions`,
`looks.describe`, `camera.perspective`, `primitives.torusKnot`,
`primitives.roundedBox`, `primitives.cylinder`, `primitives.plane`,
`material.chrome`, `material.emissive`, `material.pbr`, `app.onFrame`,
`app.nodes.require`.

## Change first

1. Put your numbers in `BARS` and your words in the `text3D(...)` calls.
2. Retime the beats or add new ones in the `onFrame` block; change
   `LOOP_SECONDS` for a longer loop.
3. Replace the sculpture with your product:

   ```bash
   npx @aura3d/cli@latest assets resolve "wireless headphones" --name product
   ```

   then use `model(assets.product)` with `.runtime({ id: "product", mutable:
   true })` so the beat code can still move it.

Agent skills written into this project: `aura3d-scene-authoring` and
`aura3d-materials-environments`, plus the core set.

## Links

- Patterns to copy: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site and docs: https://aura3d.auraone.ai/
