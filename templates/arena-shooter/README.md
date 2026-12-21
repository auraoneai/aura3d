# Aura3D Arena Shooter

A top-down wave shooter seen from a 60 degree pitch, mounted with `createGame`
from `@aura3d/engine/game`. You fly a typed ship around a bounded deck, shoot
pooled bolts at typed drones that arrive in waves, and survive on a shield
meter. Movement is arcade kinematics; no physics engine is installed by
default.

## What it does out of the box

- Typed Kenney Space Kit models (`assets.ship`, `assets.drone`,
  `assets.planet`, CC0-1.0) under the `space` look, plus a gloss deck,
  emissive rim rails and a one-draw `instances.sphere(...)` starfield.
- Controls: WASD or arrows move, Space or J fires, Escape pauses, R resets.
  Gamepad is on.
- Waves: each wave queues more drones (`waveDroneBase`), spawns one every
  `spawnIntervalSeconds`, and speeds drones up per wave. Clearing a wave adds
  `scorePerWave x wave`; each kill adds `scorePerKill`.
- Drone contact costs one shield (`shieldMax`) with a short invulnerability
  window (`invulnSeconds`); zero shield ends the run.
- Drones and bolts are fixed pools of runtime nodes created at scene build
  (`DRONE_POOL`, `BOLT_POOL`) and toggled on and off; nothing mounts at
  runtime.
- The HUD shows shield, wave, score, kills and objective, with a Pause button;
  `game.hud.*` bindings describe it for evidence.
- `game.effects(...)` adds hit sparks; `game.eventLog(...)` records spawns,
  kills and wave clears.
- `window.__AURA3D_ARENA_SHOOTER__` publishes status, wave, shield, kills, pool
  occupancy, typed asset ids, look and events.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: route-health, playable, screenshot
```

Run `npm run test:browser` on a machine with a GPU browser. Before deploying,
run `npx @aura3d/cli@latest check-deploy --dist dist`.

## Engine APIs used

- `@aura3d/engine`: `game.input`, `game.runtimeNode`, `game.effects`,
  `game.eventLog`, `game.hud.health`, `game.hud.score`, `game.hud.round`,
  `game.hud.objective`, `game.hud.eventLog`, `game.hud.bindings`,
  `camera.rigs.fromSpec`, `camera.perspective`, `instances.sphere`,
  `looks.preset`, `looks.describe`, `ui.text`, `ui.button`, `ui.setText`,
  `model`, `scene`.
- `@aura3d/engine/game`: `createGame`.

## Change first

1. Retune the game in `TUNING` (`shipSpeed`, `boltSpeed`,
   `fireCooldownSeconds`, `spawnIntervalSeconds`, `droneSpeedBase`,
   `droneSpeedPerWave`, `shieldMax`, scoring).
2. Resize the play area with `ARENA` and the camera with `CAMERA`
   (`distance`, `pitchRadians`, `fov`).
3. Swap the enemy model, keeping the `drone` key:

   ```bash
   npx @aura3d/cli@latest assets resolve "low poly space drone" --name drone
   ```

4. Raise `DRONE_POOL` or `BOLT_POOL` if later waves need more live actors.

## Optional physics

To opt into physical simulation, install the backend-neutral contract and the
Rapier adapter:

```bash
npm run enable:physics
```

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-materials-environments`
and `aura3d-game-art` for this template.

## Links

- Game checklist: https://github.com/auraoneai/aura3d/blob/main/docs/agents/new-game-checklist.md
- Build a game with `createGame`: https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-a-game.md
- Browser-game skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-browser-game/SKILL.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
