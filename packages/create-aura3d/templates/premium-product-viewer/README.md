# Aura3D Premium Product Viewer

A product viewer for materials that need more than base PBR. The hero is the
Khronos glTF-Sample-Assets **ToyCar** (CC0-1.0), the sample that exercises
`KHR_materials_clearcoat`, `KHR_materials_transmission` and
`KHR_materials_sheen`, shown on a studio plinth.

The composition follows the three.js example
`webgl_materials_physical_clearcoat`. It is a composition reference only, not
a parity claim: the look and the material stack come from Aura3D.

## What it does out of the box

- Renders `assets.product` (ToyCar) with `targetMaxDimension` sizing on a
  `primitives.cylinder` plinth with a `material.pbr` surface.
- Lights it with the `product-studio` look (studio HDRI, key shadow, neutral
  backdrop, grade).
- Frames the car with `camera.frameAsset(...)` using the car mesh's measured
  bounds (the GLB also contains a large fabric mesh under the car, so the
  template passes the car's own size).
- Orbit drag via `interactions.orbit`.
- Publishes `window.__AURA3D_PREMIUM_PRODUCT_VIEWER__` with the look, hero
  asset and provenance.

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
`looks.preset`, `looks.describe`, `camera.frameAsset`, `interactions.orbit`,
`primitives.cylinder`, `material.pbr`.

## Change first

1. Swap in your product and delete the ToyCar bounds constants
   (`ASSET_MAX_DIMENSION`, `CAR_SIZE`, ...); pass `assets.product` straight to
   `camera.frameAsset`:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/watch.glb --name product
   npx @aura3d/cli@latest assets inspect public/aura-assets/<file>.glb
   ```

2. Adjust `PRODUCT_MAX_DIMENSION` and `PLINTH_TOP` for the product's size.
3. Try another look id, e.g. `looks.preset("portrait")`.

## Porting from three.js

This template was named `three-compat-premium-product-viewer`; the old name
still scaffolds it with a deprecation warning. To port existing three.js code,
run the codemod and record each manual rewrite:

```bash
npx @aura3d/cli@latest migrate three "src/**/*.ts" --report
```

Agent skills written into this project: `aura3d-threejs-migration` and
`aura3d-materials-environments`, plus the core set.

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
