# Aura3D Asset Inspector

A bench for checking a real GLB before you build a scene around it: scale,
materials and shadows, with the diagnostics overlay on.

## What it does out of the box

- Renders the Kenney Car Kit sedan-sports GLB (`assets.asset`, CC0-1.0) on a
  neutral inspection stage (`primitives.box`, `material.pbr`), at the size the
  file was made in (`scaleMode: "world"`): 1.30 x 1.10 x 2.55 m. The stage and
  the camera follow the asset's bounds.
- Places a 25 cm reference cube next to the asset so you can judge scale.
- Turns on the diagnostics overlay with `createAuraApp(..., { diagnostics: {
  overlay: true } })` (backend, draw calls and frame stats on screen).
- Lights the asset with the `product-studio` look and uses `camera.orbit(...)`
  plus `interactions.orbit`.
- Publishes `window.__AURA3D_ASSET_INSPECTOR__` with the look, asset id, URL,
  bounds in metres and provenance.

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

`createAuraApp` (with `diagnostics: { overlay: true }`), `scene`, `model`,
`looks.preset`, `looks.describe`, `camera.orbit`, `interactions.orbit`,
`primitives.box`, `material.pbr`.

## Change first

1. Admit the asset you want to inspect under the same key, and read its CLI
   report next to the rendered view:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/candidate.glb --name asset
   npx @aura3d/cli@latest assets inspect public/aura-assets/<file>.glb
   npx @aura3d/cli@latest assets validate
   ```

2. Move the reference cube next to the part you care about. If the asset is not
   at a sensible size, fix the file; `scaleMode: "world"` never hides it.
3. Switch `LOOK_ID` to `outdoor-day` or `night-city` to see how the materials
   behave under a different environment.

## Porting from three.js

This template was named `three-compat-asset-inspector`; the old name still
scaffolds it with a deprecation warning. To port existing three.js loader code
(`GLTFLoader` becomes `model(assets.x)`), run
`npx @aura3d/cli@latest migrate three "src/**/*.ts" --report`.

Agent skills written into this project: `aura3d-threejs-migration`, plus the
core set (`aura3d-core`, `aura3d-art-direction`, `aura3d-assets`,
`aura3d-scene-authoring`, `aura3d-evidence-review`).

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
