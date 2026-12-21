# Aura3D Procedural Scene

A starting point for scenes with no admitted model. A jointed robot built
only from primitives stands on a chequered floor under a look preset and
plays an idle animation driven from `onFrame`. No GLB is loaded.

## What it does out of the box

- Builds the robot from `primitives.capsule`, `primitives.sphere`,
  `primitives.box` and `primitives.cylinder` nested in `group(...)` joints.
  Each joint's origin is its pivot, and each is registered with
  `.runtime({ id, mutable: true })` so it can be moved at runtime.
- Uses `material.pbr` for steel and dark parts and `material.emissive` for the
  glowing core and visor.
- Lights the scene with the `character-showcase` look, with overrides
  (`fogDensityScale`, `exposureEv`, `background`) and spreads
  `looks.appOptions(...)` into the app options.
- Frames the robot with `camera.auto({ subject: "robot", fill: 0.7 })` and
  adds `interactions.orbit`.
- In `app.onFrame`, a breathing cycle moves the hips, chest, head, shoulders
  and elbows through `app.nodes.require(id).setPosition/setRotation`.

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
runner with a GPU browser. Label this route `procedural` until a judged
capture supports a stronger claim.

## Engine APIs used

`createAuraApp`, `scene`, `group`, `looks.preset`, `looks.appOptions`,
`looks.describe`, `camera.auto`, `interactions.orbit`, `primitives.capsule`,
`primitives.sphere`, `primitives.box`, `primitives.cylinder`,
`primitives.plane`, `material.pbr`, `material.emissive`, `app.onFrame`,
`app.nodes.require`.

## Change first

1. Replace the robot with your own subject; keep the look, the `group` joint
   structure and the `onFrame` driver.
2. Retime the idle cycle in the `onFrame` block, or add a joint and drive it
   by its runtime id.
3. When a real model fits better, admit one with
   `npx @aura3d/cli@latest assets resolve "<object>" --name hero` and render
   it with `model(assets.hero)`.

Recipes 8 to 15 cover more scenes without models: terrain, props, a PBR
viewer, custom-shader water, sky and day/night, fire and a night street.

Agent skills written into this project: `aura3d-scene-authoring` and
`aura3d-materials-environments`, plus the core set.

## Links

- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site and docs: https://aura3d.auraone.ai/
