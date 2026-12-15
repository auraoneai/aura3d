# Game lifecycle

Use the public `@aura3d/engine/game` entry to mount a game on a page with
a `#game` canvas. Keep the game instance for the lifetime of that route.

```ts
import { primitives, scene } from "@aura3d/engine";
import { createGame } from "@aura3d/engine/game";

export function mountArena() {
  const game = createGame({
    id: "arena",
    target: "#game",
    scene: () => scene().add(primitives.box({ name: "player" }))
  });
  game.start();
  return game;
}

export async function leaveArena(game: ReturnType<typeof mountArena>) {
  await game.dispose();
}
```

Await teardown before mounting another game on the same canvas. Disposing
the underlying app also starts game cleanup. Calling `game.dispose()` again
lets the route observe asynchronous cleanup failures. Create a fresh
instance when the player returns.
