# Aura3D Cinematic Scene

A cinematic hero shot built from a prompt plan. `src/main.ts` describes the
scene with `definePromptPlan` (subject, style, environment, camera, lighting,
effects, interaction) and compiles it with `compilePromptPlanV2` in strict
mode, so any field the engine cannot apply fails the compile instead of being
silently dropped.

## What it does out of the box

- Places the typed hero GLB (`assets.hero`) in a rainy neon alley at night.
- The environment text resolves the `night-city` look; the camera uses the
  `cinematic-dolly` preset and the lighting uses `neon-practicals`.
- Applies four effects through the engine: `rain` (camera-following particle
  volume), `fog`, `bloom` and `wet-reflection` (screen-space reflections).
- Orbit interaction is enabled.
- Writes the compile report to `window.__AURA3D_CINEMATIC_SCENE__`: look,
  camera, lighting preset, `appliedEffects`, `rejected` (empty on success),
  `visualSystems` (what the compiled scene actually contains), style grade,
  warnings and repair hints.
- Under WebDriver it steps 45 frames at 1/60 s after `app.ready()` so captures
  show the lit shot instead of the first dark frame.

The route-health spec asserts the `night-city` look, the `cinematic-dolly`
camera, the four applied effects and an empty `rejected` list. Before
presenting this route as product proof, follow the cinematic quality checklist
linked below.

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

`definePromptPlan`, `compilePromptPlanV2` (with `{ unsupported: "reject" }`),
`createAuraApp` (with `autoStart`), `app.ready()`, `app.stepAsync()`.

## Change first

1. Swap the hero. Keep `subject: { asset: assets.hero }`:

   ```bash
   npx @aura3d/cli@latest assets add ./assets/hero.glb --name hero
   npx @aura3d/cli@latest assets resolve "vintage motorcycle" --name hero
   ```

2. Rewrite `style`, `environment` and `effects` in the plan. If the compile
   throws, read the error: it names the field that has no engine mapping.
3. Check `window.__AURA3D_CINEMATIC_SCENE__.visualSystems` in the browser
   console after each change to see what the scene really contains.
4. Run the look-dev loop (`npx @aura3d/cli@latest look capture`, then judge).

Agent skills written into this project: `aura3d-materials-environments` and
`aura3d-character-animation`, plus the core set.

## Links

- Cinematic quality checklist: https://github.com/auraoneai/aura3d/blob/main/docs/agents/cinematic-scene-quality.md
- Template catalogue: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Site and docs: https://aura3d.auraone.ai/
