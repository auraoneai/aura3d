# Aura3D Material Authoring

A material lab: a row of swatch spheres, each in a different built-in material,
next to one typed GLB so you can compare authored materials with a real
asset's own material stack.

## What it does out of the box

- Builds a 64x32-segment UV sphere in TypeScript (`uvSphereGeometry` in
  `src/main.ts`) and renders it five times through `geometry.custom(...)`,
  once per material: `material.pbr`, `material.metal`,
  `material.blackRubber`, `material.clearGlass` and
  `material.glowingEmissive`.
- Places the swatches on a bench made with `primitives.box`.
- Adds the Kenney Car Kit sedan-sports GLB (`assets.glbSwatch`, CC0-1.0)
  behind the row with its authored materials untouched.
- Lights everything with the `product-studio` look and uses
  `camera.orbit(...)` plus `interactions.orbit`.
- Publishes `window.__AURA3D_MATERIAL_AUTHORING__` (look, swatch count,
  tessellation, GLB provenance).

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

`createAuraApp`, `scene`, `model`, `geometry.custom`, `looks.preset`,
`looks.describe`, `camera.orbit`, `interactions.orbit`, `primitives.box`,
`material.pbr`, `material.metal`, `material.blackRubber`,
`material.clearGlass`, `material.glowingEmissive`.

## Change first

1. Edit the `swatches` array: change colours and roughness, or add other
   `material.*` builders (for example `material.fabric`, `material.ceramic`,
   `material.lacquer`, `material.brushedMetal`).
2. Replace the comparison GLB with the asset you are matching:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/sample.glb --name glbSwatch
   ```

3. For texture sets, PBR maps or HDRIs, admit them with
   `npx @aura3d/cli@latest assets add <file> --type texture` and follow the
   `aura3d-materials-environments` skill.
4. To restyle an admitted mesh without changing its geometry, use the
   `aura3d-retexture` skill workflow.

## Porting from three.js

This template was named `three-compat-material-authoring`; the old name still
scaffolds it with a deprecation warning. `MeshStandardMaterial` and
`MeshPhysicalMaterial` setups map to `material.*` builders; run
`npx @aura3d/cli@latest migrate three "src/**/*.ts" --report` for a rewrite
report.

Agent skills written into this project: `aura3d-threejs-migration` and
`aura3d-materials-environments`, plus the core set.

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
