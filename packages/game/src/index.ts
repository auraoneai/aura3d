/**
 * @aura3d/game — real C-24 entry (PRD-09 day-0).
 *
 * The C-24 contract slot is DEFINED here (CONTRACTS.md §3.8: no slot exists
 * in `contracts/game.ts` — the stub is exported directly). The entry calls
 * `slot.provide(realCreateGame)` once at module load; `createGame` resolves
 * `slot.get(resolveQrFlags(...))` so callers get the real impl iff
 * `A3D_QR_GAME` is on and the stub otherwise.
 */

import { defineContractSlot } from "@aura3d/rendering/contracts";
import {
  createGame as stubCreateGame,
  resolveQrFlags
} from "@aura3d/engine";
import {
  createGameImpl,
  createGameImplWithPhysicsWorldAccess,
  type GameAppWithPhysicsWorldAccess,
  type GamePhysicsWorldAccess,
  type Prd09CreateGameOptions,
  type Prd09Game
} from "./createGame";
import { createGameForSlot } from "./gameCore";

/**
 * The switch that decides which implementation `createGame` runs. With the `A3D_QR_GAME` flag on it returns the
 * real game runtime ({@link createGameImpl}); with the flag off it returns a fallback that throws
 * `CREATE_GAME_ROOT_UNAVAILABLE_V1`. Importing `createGame` from this entry turns the flag on by default, so most
 * games never touch this. Read `provided` and `get(flags)` in tests; `provide` has already been called and throws
 * if called again.
 * @example
 * ```ts
 * import { resolveQrFlags } from "@aura3d/engine";
 * import { C24_GAME_SLOT, createGameImpl } from "@aura3d/engine/game";
 *
 * const flags = resolveQrFlags({ options: ["game"] });
 * console.log(C24_GAME_SLOT.provided); // true: the runtime was registered when this module loaded
 * console.log(C24_GAME_SLOT.get(flags) === createGameImpl); // true: with the game flag on, the real runtime
 * ```
 */
export const C24_GAME_SLOT = defineContractSlot<typeof stubCreateGame>(
  "C-24",
  "prd09",
  "A3D_QR_GAME",
  stubCreateGame
);

C24_GAME_SLOT.provide(createGameImpl as typeof stubCreateGame);

/**
 * Creates a whole game on a canvas or container: the 3D app, a session (state, pause, time scale, hit-stop), a
 * HUD, touch controls, sound, particles and juice, plus the test beacon. It mounts the scene and builds its DOM at
 * once and returns synchronously. Call `game.start()` to begin and await `game.ready()` to know the first drawn
 * frame is on screen (the session is then `playing`); drive your logic from `game.app.onFrame`. Call
 * `game.dispose()` when leaving. Passing `qualityRebuild: { flags: ["-game"] }` (or `?a3d-qr=-game`) opts out and
 * makes this throw `CREATE_GAME_ROOT_UNAVAILABLE_V1`.
 * @example
 * ```ts
 * import { primitives, scene } from "@aura3d/engine";
 * import { createGame } from "@aura3d/engine/game";
 *
 * const game = createGame({
 *   id: "arena", target: "#game",
 *   scene: () => scene().add(primitives.box({ name: "player" })),
 *   hud: { theme: "arcade-neon", widgets: [{ id: "score", kind: "score", anchor: "top-left", label: "Score" }] },
 *   juice: { hit: { shake: 0.4, hitStop: 0.05 } }
 * });
 * game.app.onFrame(({ dt }) => console.log(game.session.scaledDt(dt))); // step your game with this
 * game.start();
 * void game.ready().then(() => { game.hud.set("score", 100); game.juice.fire("hit"); });
 * ```
 */
export const createGame = createGameForSlot(C24_GAME_SLOT, resolveQrFlags);

/**
 * Stage a separate C-24 slot for one engine entry. The supplied
 * app factory captures that entry's physics access; neither the provider nor
 * the slot is shared with the legacy entry or another factory invocation.
 * It returns that entry's own `C24_GAME_SLOT` and `createGame`. Engine entry points call this; games import
 * `createGame` directly.
 * @internal
 * @example
 * ```ts
 * import { createGameApp, primitives, scene } from "@aura3d/engine";
 * import { createGameEntryWithPhysicsWorldAccess } from "@aura3d/engine/game";
 *
 * // An entry with its own physics provider. Every game it creates is mounted through the factory below.
 * const physics = { preload: async () => undefined, requireReady: () => ({ gravity: -9.81 }) };
 * const entry = createGameEntryWithPhysicsWorldAccess(physics, (_access, target, options) => createGameApp(target, options));
 * const game = entry.createGame({ id: "arena", target: "#game", scene: () => scene().add(primitives.box({ name: "player" })) });
 * console.log(entry.C24_GAME_SLOT.provided, game.id); // true, "arena"
 * ```
 */
export function createGameEntryWithPhysicsWorldAccess<TAccess extends GamePhysicsWorldAccess>(
  access: TAccess,
  createGameAppWithAccess: GameAppWithPhysicsWorldAccess<TAccess>
) {
  const slot = defineContractSlot<typeof stubCreateGame>("C-24", "prd09", "A3D_QR_GAME", stubCreateGame);
  const createGameForEntry = <TCue extends string, TEvent extends string>(
    options: Prd09CreateGameOptions<TCue, TEvent>
  ): Prd09Game<TCue, TEvent> => createGameImplWithPhysicsWorldAccess(access, createGameAppWithAccess, options);
  slot.provide(createGameForEntry as typeof stubCreateGame);
  return { C24_GAME_SLOT: slot, createGame: createGameForSlot(slot, resolveQrFlags) } as const;
}

export { createGameImpl } from "./createGame";
export * from "./shared";
