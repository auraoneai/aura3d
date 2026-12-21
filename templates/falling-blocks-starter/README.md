# Aura3D Falling Blocks Starter

A keyboard-playable falling-block puzzle on the `game.fallingBlocks(...)` kit
and the `createGame` shell from `@aura3d/engine/game`. The board, the seven
piece shapes, hold, line clear, scoring and a replay checksum all come from the
kit; the template renders them as glossy typed blocks inside an arcade
cabinet.

## What it does out of the box

- A 10 x 22 board (2 hidden rows) seeded with a prepared line so the first
  clear is reachable. `seed: 7` makes the piece order deterministic.
- Every cell is an instance of the typed `quaterniusCubeCrate` model. The
  settled board is one `instances.model(...)` mesh rebuilt on lock, line clear
  and reset; the active piece, board frame, hold preview and line-clear flash
  are runtime `model()` nodes of the same asset. The cabinet is the typed
  `quaterniusWallModular` model.
- Controls: A/D or arrows move, W/Up/X rotate right, Q/Z rotate left, S/Down
  soft drop, Space hard drop, C or Shift hold, R reset. The `dpad-2btn` touch
  preset covers phones.
- The DOM HUD shows score, lines, level, active piece, held piece and the
  board checksum under the `arcade-neon` HUD theme.
- The `neon-arcade` look supplies sky, key light, fog and grade; the camera is
  a static orthographic rig.
- `game.eventLog(...)` records lock, clear and hold events, and the route
  publishes HUD bindings and board state through `app.evidence(...)`.

## Run it

```bash
npm install
npm run dev            # Vite on 127.0.0.1
npm run build          # typecheck + vite build
npm test               # prints the remote-runner notice, then typechecks
npm run test:browser   # Playwright: tests/playable.spec.ts (move, rotate, hold, reset, line clear)
```

Run `npm run test:browser` on a machine with a GPU browser. Before deploying,
run `npx @aura3d/cli@latest check-deploy --dist dist`.

## Engine APIs used

- `@aura3d/engine`: `game.fallingBlocks` (`move`, `rotate`, `softDrop`,
  `hardDrop`, `hold`, `tick`, `snapshot`), `game.eventLog`, `game.runtimeNode`,
  `instances.model`, `camera.rigs.static`, `camera.orthographic`, `gameFeel`,
  `looks.preset`, `material`, `model`, `primitives`, `scene`.
- `@aura3d/engine/game`: `createGame` and `sfxUrl`.

## Change first

1. Change the rules in the `game.fallingBlocks({...})` call: `width`,
   `height`, `seed`, `gravityFrames` (set lower for automatic falling) and
   `lockDelayFrames`.
2. Recolour pieces in `pieceColors`, or change `FRAME_COLOR` and
   `FRAME_ACCENT`.
3. Swap the block model, then check `RENORM` still scales it to one cell:

   ```bash
   npx @aura3d/cli@latest assets resolve "bevelled cube block" --name quaterniusCubeCrate
   ```

4. Rebind keys in `inputOptions.actions`.

## Agent skill

`create-aura3d` installs `aura3d-browser-game`, `aura3d-materials-environments`
and `aura3d-game-art` for this template.

## Links

- Game checklist: https://github.com/auraoneai/aura3d/blob/main/docs/agents/new-game-checklist.md
- Build a game with `createGame`: https://github.com/auraoneai/aura3d/blob/main/docs/agents/build-a-game.md
- Browser-game skill: https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/aura3d-browser-game/SKILL.md
- All templates: https://github.com/auraoneai/aura3d/blob/main/docs/agents/templates.md
- Site: https://aura3d.auraone.ai/
