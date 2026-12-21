# Aura3D Character Viewer

A viewer for a rigged character: the model plays an idle clip on a pedestal
in a small forest clearing, with orbit control. Use it to check a character's
rig, clips and materials before animating it in a game or episode.

## What it does out of the box

- Renders the rigged Kenney Mini Forest archer (`assets.character`,
  CC0-1.0) and plays its `idle` clip with `.animate({ clip: "idle", speed: 1
  })`.
- Stands the character on a `primitives.cylinder` pedestal, with a clearing
  of primitive trees, canopies and rocks behind it (delete the `clearing` and
  `rocks` arrays for a clean stage).
- Lights it with the `character-showcase` stage look.
- Uses `camera.orbit(...)` plus `interactions.orbit`.
- Publishes `window.__AURA3D_CHARACTER_VIEWER__` with the look, asset id, the
  clip list from `assets.character.metadata.animations` and the playing clip.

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

`createAuraApp`, `scene`, `model(...).animate(...)`, `scene().addMany`,
`looks.preset`, `looks.describe`, `camera.orbit`, `interactions.orbit`,
`primitives.cylinder`, `primitives.sphere`, `material.pbr`.

## Change first

1. Swap in your own rigged character and list its clips:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/hero.glb --name character
   npx @aura3d/cli@latest assets inspect public/aura-assets/<file>.glb --animation
   ```

2. Change `clip: "idle"` to one of the clip names that `assets inspect`
   reports (or read `assets.character.metadata.animations`).
3. For blended locomotion, clip events, morph targets or visemes, follow the
   `aura3d-character-animation` skill (`createAnimationController`).

## Porting from three.js

This template was named `three-compat-character-viewer`; the old name still
scaffolds it with a deprecation warning. `AnimationMixer` code maps to
`model(...).animate(...)` and the animation controller; run
`npx @aura3d/cli@latest migrate three "src/**/*.ts" --report` for a rewrite
report.

Agent skills written into this project: `aura3d-threejs-migration` and
`aura3d-character-animation`, plus the core set.

## Links

- three.js to Aura3D mapping: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
