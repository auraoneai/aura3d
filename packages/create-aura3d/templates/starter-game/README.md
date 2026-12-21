# Aura3D Small Game Starter ("Gem Grove")

The smallest game starter, written directly on `createAuraApp` and
`createFixedStepLoop` from `@aura3d/engine` in one file (`src/main.ts`). Walk a
rigged Kenney archer around a grassy island and collect ten gems before the
45 second timer runs out. It shows the shape every Aura3D game shares: a look
first, typed assets for the player and props, a deterministic fixed-step
simulation, a DOM HUD, and a restart.

## What it does out of the box

- Controls: WASD or arrow keys move, R restarts.
- The player (`assets.player`, Kenney Mini Forest, CC0-1.0) crossfades between
  its `idle` and `walk` clips as it starts and stops moving.
- Ten gems sit on two rings and bob and spin until collected. Trees and rocks
  are seeded `instances.model(...)` sets around the rim (`assets.tree`,
  `assets.rocks`).
- The simulation runs at 1/60 s steps with no `Date.now` or `Math.random`, so
  runs are repeatable. The round clock starts only after `app.ready()`
  resolves, so loading never eats play time.
- The player is clamped to the island; the follow camera is driven with
  `app.camera.setPose(...)` each frame.
- The DOM HUD shows gems collected, time left and win or time-up messages.
- The `outdoor-day` look, tuned through `looks.preset(LOOK_ID, { exposureEv,
  fogDensityScale, grade })`, supplies sky, sun, fog and grade.
- `window.__AURA3D_STARTER__` exposes the look, hero asset and a `state()`
  reader for tests.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: route-health, screenshot
npx @aura3d/cli@latest check-deploy --dist dist
```

Run `npm run test:browser` on a machine with a GPU browser.

## Engine APIs used

`createAuraApp`, `createFixedStepLoop`, `app.input`, `app.nodes.require`,
`app.camera`, `app.ready`, `app.diagnostics`, `looks.preset`,
`looks.appOptions`, `looks.describe`, `instances.model`, `model`,
`material.pbr`, `material.emissive`, `primitives.plane`,
`primitives.cylinder`, `primitives.polyhedron`, `camera.perspective`, `scene`.

## Change first

1. Change the rules in `step()`: `ROUND_SECONDS`, `SPEED`, the pickup radius,
   or the win condition. Keep simulation in `step` and node updates in
   `render`.
2. Move or add gems by editing `GEMS`; resize the island with `ISLAND_RADIUS`.
3. Swap the player for another rigged character with `idle` and `walk` clips
   (or rename the clips in `render`):

   ```bash
   npx @aura3d/cli@latest assets resolve "rigged low poly adventurer" --name player
   ```

4. Need pause, touch controls, sound cues and results screens? Move to
   `createGame` from `@aura3d/engine/game`, as the `mini-game` template does.

## Related starters

This is one of five starters (`starter-product`, `starter-outdoor`,
`starter-interior`, `starter-game`, `starter-presentation`) that share one
shape: look preset, then subject, then camera, then per-frame updates. Label
a route built from it `starter` until a judged capture supports a stronger
claim.

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-character-animation`
and `aura3d-materials-environments` for this template.

## Links

- First-screen patterns: https://github.com/auraoneai/aura3d/blob/main/docs/agents/first-screen.md
- Build a game with `createGame`: https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-a-game.md
- API signatures: https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md
- Recipes: https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
