# Aura3D Racing Starter

A keyboard-playable arcade kart race on the `game.racing(...)` kit and the
`createGame` shell from `@aura3d/engine/game`. A typed sports car laps a typed
kart circuit through six checkpoint gates for three laps. The kit is an arcade
model (route progress, throttle, steering, drift, boost); it is not a physical
tyre or motorsport simulation.

## What it does out of the box

- The car (`assets.carModel`) and circuit (`assets.trackModel`) are typed GLBs
  rendered at real-world scale under the `golden-hour` look.
- `game.racing(...)` runs a 7-point loop (`route` in `src/main.ts`) with six
  checkpoints, `lapsToWin: 3`, the `bicycle` vehicle model and chassis
  presentation.
- Controls: W/Up throttle, S/Down brake, A/D or arrows steer, Space drift,
  Shift boost, R reset. The `steer-pedals` touch preset covers phones.
- `camera.rigs.chase(...)` follows the car with speed-scaled FOV.
- The DOM HUD shows lap, checkpoint, speed, lap time and objective under the
  `motorsport` HUD theme; HUD bindings are also published through
  `app.evidence(...)`.
- Sound cues (checkpoint, lap, finish, off-track, boost) via `sfxUrl(...)` and
  a `juice` map for punch, shake and rumble.
- `game.eventLog(...)` records race events; `window.__AURA3D_RACING_STARTER__`
  exposes the live race state.
- `tests/geometry-certification.json` holds the committed output of
  `aura3d assets certify-game-geometry --category racing` for this circuit.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: tests/playable.spec.ts (keyboard, checkpoints, laps)
```

Run `npm run test:browser` on a machine with a GPU browser. Before deploying,
run `npx @aura3d/cli@latest check-deploy --dist dist`.

## Engine APIs used

- `@aura3d/engine`: `game.racing`, `game.eventLog`, `game.runtimeNode`,
  `camera.rigs.chase`, `camera.perspective`, `gameFeel`, `looks.preset`,
  `material`, `model`, `primitives`, `scene`.
- `@aura3d/engine/game`: `createGame` and `sfxUrl`.

## Change first

1. Reshape the track: edit `route.points` and `route.checkpoints`, and keep
   `ROUTE_SCALE`, `ROUTE_BOUNDS` and `TRACK_Y` matched to your circuit model.
2. Retune handling in the `game.racing({...})` call: `maxSpeed`,
   `acceleration`, `drag`, `steerRate`, `lapsToWin`.
3. Swap the car, then re-certify the track if you also replace it:

   ```bash
   npx @aura3d/cli@latest assets resolve "low poly race car" --name carModel
   npx @aura3d/cli@latest assets certify-game-geometry --category racing
   ```

4. Adjust the chase camera through `CHASE` (back, up, lookUp, fov).

Before calling a derived route public-quality, prove the car stays visibly on
the road surface, capture a readable screenshot, and pass visual review.

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-materials-environments`
and `aura3d-game-art` for this template.

## Links

- Game checklist: https://github.com/auraoneai/aura3d/blob/main/docs/agents/new-game-checklist.md
- Build a game with `createGame`: https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-a-game.md
- Browser-game skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-browser-game/SKILL.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
