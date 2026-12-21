# Aura3D Fighting Game

A one-round, player-versus-AI 2.5D fighter built on the public game runtime:
`createGame` from `@aura3d/engine/game` mounts the route, and the `game.*`
and `games.fighting.*` helpers from `@aura3d/engine` supply movement, combat,
camera, stage and evidence. Two rigged fighters stand on a `neon-dojo` stage
under the `arena-fight` look.

## What it does out of the box

- Player and rival are typed rigged GLBs (`auraclashPlayerRig`,
  `auraclashRivalRig` in `src/aura-assets.ts`). If a fighter asset is removed,
  the route falls back to labelled placeholder bodies and reports
  `proofMode: "source-placeholders"` instead of `"typed-assets"`.
- Controls: A/D or arrows move, W/Up/Space jump, Shift dash,
  Q guard, J light, K heavy, L special (light, heavy, special within 650 ms
  also fires the special), Escape pause. Gamepad is on. The `dpad-4btn`
  touch preset covers phones.
- The rival walks in and throws a heavy attack on a cooldown when in range.
- `game.combatWorld(...)` resolves hitboxes, hurtboxes, guard, hit-stop, stun
  and recovery; moves are declared in `src/game/moves.ts`.
- The DOM HUD shows both health bars, meter, a 99 s round timer, replay status
  and Replay/Pause buttons. "Run replay" plays a recorded input sequence
  through `game.inputReplay(...)` and `game.inputReplayDriver(...)`.
- `game.cameraDirector(...)` frames both fighters through `camera.rigs.fighting`;
  `createGame` plays hit, block, special and dash sound cues and the `juice`
  map (hit-stop, shake, punch, flash, rumble).
- `app.evidence(...)` publishes combat, HUD and accessibility state to
  `window.__AURA3D_GAME_EVIDENCE__`.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: route-health, gameplay-smoke, certified-rig
```

Run `npm run test:browser` on a machine with a GPU browser. Before deploying,
run `npx @aura3d/cli@latest check-deploy --dist dist`.

## Engine APIs used

- `@aura3d/engine`: `game.kinematicBody`, `game.jumpAssist`,
  `game.combatWorld`, `game.collider.capsule`, `game.input`,
  `game.inputReplay`, `game.inputReplayDriver`, `game.effects`,
  `game.cameraDirector`, `game.debug.overlay`, `game.touchControls`,
  `game.runtimeNode`, `games.fighting.controls`, `games.fighting.stagePreset`,
  `games.fighting.validateStage`, `AnimationController`, `camera.rigs.fighting`,
  `effects.bloom`, `lights.directional`, `looks.preset`, `ui.text`,
  `ui.button`, `ui.setText`, `gameFeel`, `scene`, `model`.
- `@aura3d/engine/game`: `createGame` and `sfxUrl`.

## Source layout

- `src/main.ts`: mount, frame loop, rival AI, HUD and evidence.
- `src/game/fighters.ts`: typed fighter resolution, fighter nodes and the
  `AnimationController` per fighter (`REQUIRED_FIGHTER_CLIPS`).
- `src/game/moves.ts`: `lightMove`, `heavyMove`, `specialMove` hitbox data.
- `src/game/stage.ts`: `games.fighting` stage, colliders, touch layout and the
  source-level readiness declaration.

## Change first

1. Tune moves in `src/game/moves.ts` (damage, active frames, knockback).
2. Change the rival in `src/main.ts`: the `aiCooldown` value and the range
   checks around `combat.beginAttack("rival", ...)`.
3. Swap a fighter, keeping the asset key so `src/game/fighters.ts` still finds it:

   ```bash
   npx @aura3d/cli@latest assets resolve "animated humanoid fighting character" --name auraclashPlayerRig --profile fighting-character
   npx @aura3d/cli@latest assets validate-game --profile fighting-character --json
   ```

   If no candidate passes the profile gate, keep the current fighters and do
   not type a GLB URL.
4. Change `LOOK_ID` or the stage preset passed to `games.fighting.stagePreset`.

The readiness declaration in `src/game/stage.ts` is not launch evidence. Keep
command output, evidence JSON and screenshots before claiming a route is ready.

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-materials-environments`,
`aura3d-character-animation` and `aura3d-game-art` for this template.

## Links

- Game checklist: https://github.com/auraoneai/aura3d/blob/main/docs/agents/new-game-checklist.md
- Build a game with `createGame`: https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-a-game.md
- Browser-game skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-browser-game/SKILL.md
- Character-animation skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-character-animation/SKILL.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
