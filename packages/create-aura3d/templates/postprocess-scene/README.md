# Aura3D Postprocess Scene

A scene built to show post-processing: emissive subjects and neon geometry on
a dark deck, with bloom from both the look's post pipeline and an explicit
`effects.bloom` node.

The composition follows the three.js example
`webgl_postprocessing_unreal_bloom`. It is a composition reference only, not a
parity claim.

## What it does out of the box

- Renders two repository-owned showcase GLBs with real emissive materials:
  `assets.luma` (`Cyberpunk_MAT`) and `assets.miko` (glow material).
- Builds a dark deck with an inlaid neon grid, three neon bars and a skyline
  of towers with lit window strips from `primitives.box` with `material.neon`
  and `material.pbr`.
- Lights the scene with the `neon-arcade` look and sets a background colour
  with `.background(...)`.
- Adds `effects.bloom({ intensity: 0.5, threshold: 0.6, radius: 0.45 })`.
- Uses `camera.orbit(...)` plus `interactions.orbit`.
- Publishes `window.__AURA3D_POSTPROCESS_SCENE__` with the look and the two
  emissive heroes.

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

`createAuraApp`, `scene`, `scene().background`, `scene().addMany`, `model`,
`effects.bloom`, `looks.preset`, `looks.describe`, `camera.orbit`,
`interactions.orbit`, `primitives.box`, `material.neon`, `material.pbr`.

## Change first

1. Tune or stack effects. Other `effects.*` builders include
   `effects.ambientOcclusion`, `effects.depthOfField`,
   `effects.contactShadows`, `effects.screenSpaceReflections` and
   `effects.volumetricFog`.
2. Replace the heroes with your own emissive models:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/sign.glb --name luma
   ```

3. Change `emissiveIntensity` on the neon bars to see how much bloom each
   source drives, or drop the explicit bloom node and rely on the look alone.

## Porting from three.js

This template was named `three-compat-postprocess-scene`; the old name still
scaffolds it with a deprecation warning. `EffectComposer` passes map to
`effects.*` nodes added to the scene; run
`npx @aura3d/cli@latest migrate three "src/**/*.ts" --report` for a rewrite
report.

Agent skills written into this project: `aura3d-threejs-migration`, plus the
core set (`aura3d-core`, `aura3d-art-direction`, `aura3d-assets`,
`aura3d-scene-authoring`, `aura3d-evidence-review`).

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
