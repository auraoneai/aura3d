# Aura3D Character Controller

A third-person locomotion starter: keyboard input drives a pure kinematic
speed model, the speed feeds the `createLocomotionKit(...)` blend from
`@aura3d/animation`, and a rigged humanoid walks or runs around an open field
behind a shoulder camera. It is mounted with `createGame` from
`@aura3d/engine/game`. The default scaffold is kinematic and installs no
physics engine.

## What it does out of the box

- The typed rigged hero `assets.auraclashPlayerRig` plays its `Walk_Loop`
  clip, paced by speed: still when idle, normal speed when walking, faster
  when running. `HERO_HEIGHT` sets its height, 1.62 m.
- Controls: hold W/A/S/D or arrows to walk, hold Shift to run, T toggles the
  debug readout. The `dpad-2btn` touch preset covers phones.
- `stepCharacterSpeed` in `src/controller.ts` accelerates and decelerates
  toward the walk or run target speed; it is deterministic and unit-testable.
- `createLocomotionKit(...).sample(speed)` returns the idle/walk/run clip
  weights and state shown in the HUD.
- `camera.rigs.shoulder({ target: "hero", collision: true })` follows the hero
  and pulls in against the collision wall.
- `createPerformanceGovernor` from `@aura3d/engine/renderer` reports
  resolution, LOD and shadow scale in the debug readout.
- The `outdoor-day` look supplies sky, sun and grade; the field and distance
  markers are primitives for scale reference.
- `window.__AURA3D_CHARACTER_CONTROLLER_PROOF__` publishes speed, state, clip
  weights, position, yaw, look and camera rig.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: route-health, screenshot, certified-rig
```

Run `npm run test:browser` on a machine with a GPU browser. Before deploying,
run `npx @aura3d/cli@latest check-deploy --dist dist`.

## Engine APIs used

- `@aura3d/engine`: `camera.rigs.shoulder`, `camera.perspective`,
  `game.runtimeNode`, `gameFeel.create`, `looks.preset`, `material.pbr`,
  `model`, `primitives.box`, `scene`.
- `@aura3d/engine/game`: `createGame` and `sfxUrl`.
- `@aura3d/engine/renderer`: `createPerformanceGovernor`,
  `createTopDownGameRenderPreset`.
- `@aura3d/animation`: `createLocomotionKit`.

## Change first

1. Retune movement in `defaultCharacterControllerTuning`
   (`src/controller.ts`): `walkSpeed`, `runSpeed`, `acceleration`,
   `deceleration`.
2. Swap the hero for another rigged character, then set `CERTIFIED_CLIP` and
   the `createLocomotionKit` clip names to clips the new rig has (read them
   with `npx @aura3d/cli@latest assets inspect`):

   ```bash
   npx @aura3d/cli@latest assets resolve "rigged humanoid character walk run" --name auraclashPlayerRig
   ```

3. Replace the primitive field with a typed environment model, or change
   `LOOK_ID`.

## Physics capsule path (optional)

For a grounded capsule instead of the kinematic speed model, opt in to the
backend-neutral physics contract and the Rapier adapter:

```bash
npm run enable:physics
```

That script installs `@aura3d/physics` and `@aura3d/physics-rapier` at the
project's Aura3D version, so the physics backend is added only when you
choose this path. Then replace `stepCharacterSpeed` with
`createFightingCharacterController()` from `@aura3d/physics` and feed its
speed into the same locomotion kit. That path needs a physics world.

## Limits

This is not a replacement for Unity Mecanim or Unreal Control Rig: no motion
matching, no full-body IK, no ragdoll.

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-materials-environments`
and `aura3d-character-animation` for this template.

## Links

- Animation runtime support: https://github.com/auraoneai/aura3d/blob/main/docs/animation/runtime-support.md
- Known limits: https://github.com/auraoneai/aura3d/blob/main/docs/project/status/known-limits.md
- Character-animation skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-character-animation/SKILL.md
- Browser-game skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-browser-game/SKILL.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
