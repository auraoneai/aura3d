# Aura3D game shell (source of `@aura3d/engine/game`)

This directory is the source of the Aura3D game shell. It is a private workspace package and is not published to npm. You use it through the `@aura3d/engine` package:

```ts
import { createGame } from "@aura3d/engine/game";
import "@aura3d/engine/game/styles.css";
```

| Subpath | Built from | Contents |
| --- | --- | --- |
| `@aura3d/engine/game` | `src/index.ts` | `createGame`, session, HUD, menus, touch, bindings, sound, juice, feel, VFX sheets, replay, presentation mode, HMR state, autoplay, motion helpers, evidence beacon, `warmPrograms` |
| `@aura3d/engine/game/art` | `src/art` | `defineArtDirection`, `auditArtDirection`, `canvasBlankCheck`, `GAME_GENRES` |
| `@aura3d/engine/game/capture` | `src/capture` | `captureFromUrl`, `lookManifest`, `lookSignature` |
| `@aura3d/engine/game/util` | `src/util` | `clampTimeScale`, `nowSeconds` |
| `@aura3d/engine/game/styles.css` | `src/styles.css` | Default HUD, menu and touch styles |
| `@aura3d/engine/v5/game` | `src/v5.ts` | The same `createGame` for apps built on `@aura3d/engine/v5` |

## What it does

`createGame` mounts an Aura app on a canvas or container and adds what a game needs around it: a session with pause, time scale, slow motion and hit-stop; a DOM HUD with themes and widgets; pause, settings, results and loading screens; touch controls; sound cues; juice (camera punch, flash, shake, rumble, particles); input record and replay; and a test beacon. It returns synchronously; `game.ready()` resolves when the first frame is drawn.

```ts
import { primitives, scene } from "@aura3d/engine";
import { createGame } from "@aura3d/engine/game";

export function mountArena() {
  const game = createGame({
    id: "arena",
    target: "#game",
    scene: () => scene().add(primitives.box({ name: "player" })),
    juice: { hit: { shake: 0.4, hitStop: 0.05 } }
  });
  game.app.onFrame(({ dt }) => {
    const step = game.session.scaledDt(dt);
    void step;
  });
  game.start();
  return game;
}

export async function leaveArena(game: ReturnType<typeof mountArena>) {
  await game.dispose();
}
```

Keep one game instance per route. Await `game.dispose()` before mounting another game on the same canvas, and create a fresh instance when the player returns.

## How it relates to the rest of the engine

- Gameplay rules (platformer, racing, falling blocks, fighting, kart, car soccer, racket sports, mini golf), input, collision and combat are the root `game` and `games` namespaces in `@aura3d/engine`. This shell hosts them; it does not replace them.
- Physics is `app.physics` and `@aura3d/engine/physics` ([docs/concepts/physics.md](../../docs/concepts/physics.md)).
- New shell modules import engine helpers from `@aura3d/engine/v5/internal` leaf modules rather than the engine root, so they do not pull the eager physics backend into the game entry ([lessons-learned.md](../../docs/agents/lessons-learned.md), B13).

## Docs

- Entry guide with every subsystem: [docs/guides/build-a-browser-game.md](../../docs/guides/build-a-browser-game.md)
- Shell reference: [docs/api/game-kit.md](../../docs/api/game-kit.md), names on one page: [docs/api/game-cheatsheet.md](../../docs/api/game-cheatsheet.md)
- Root runtime reference: [docs/api/game-runtime.md](../../docs/api/game-runtime.md)
