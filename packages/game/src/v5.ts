/** Versioned game facade sharing the isolated engine entry's physics provider. */
import { v5PhysicsWorldAccess, createGameAppWithPhysicsWorldAccess } from "@aura3d/engine/v5/context";
import { bindFeelSound, createGame as stubCreateGame, createGameAudio, normalizeSceneSnapshot, resolveQrFlags, StubTimeController } from "@aura3d/engine/v5/internal";
import { createGameEntryWithPhysicsWorldAccess } from "./gameCore.js";
import { createGameImplWithPhysicsWorldAccess, type Prd09CreateGameOptions, type Prd09Game } from "./createGameCore.js";

const bindings = { stubCreateGame, resolveQrFlags, normalizeSceneSnapshot, StubTimeController, createGameAudio, bindFeelSound };
const entry = createGameEntryWithPhysicsWorldAccess(v5PhysicsWorldAccess, createGameAppWithPhysicsWorldAccess, bindings);

/**
 * The implementation switch of this entry's `createGame`, separate from the one in `@aura3d/engine/game`: with
 * the `A3D_QR_GAME` flag on, `get(flags)` returns this entry's real game runtime, otherwise a fallback that
 * throws `CREATE_GAME_ROOT_UNAVAILABLE_V1`. Already provided at import; `provide` throws if called again.
 */
export const C24_GAME_SLOT = entry.C24_GAME_SLOT;
/**
 * `createGame` for the versioned `@aura3d/engine/v5` entry: the same options and the same game as
 * `@aura3d/engine/game`, mounted through the v5 app factory and its entry-scoped physics provider, so a v5 game
 * never shares physics state with the root entry. Import the scene builders from `@aura3d/engine/v5` as well.
 * @example
 * ```ts
 * import { primitives, scene } from "@aura3d/engine/v5";
 * import { createGame } from "@aura3d/engine/v5/game";
 *
 * const game = createGame({
 *   id: "arena", target: "#game",
 *   scene: () => scene().add(primitives.box({ name: "player" })),
 *   juice: { hit: { shake: 0.4 } }
 * });
 * game.start();
 * void game.ready().then(() => game.juice.fire("hit"));
 * window.addEventListener("pagehide", () => { void game.dispose(); });
 * ```
 */
export const createGame = entry.createGame;

/**
 * The v5 entry's game runtime called directly, with no feature-flag check and no fallback. Prefer `createGame`;
 * use this in a test or tool that must not depend on flag state.
 * @example
 * ```ts
 * import { primitives, scene } from "@aura3d/engine/v5";
 * import { createGameImpl } from "@aura3d/engine/v5/game";
 *
 * const game = createGameImpl({
 *   id: "arena", target: document.querySelector("canvas")!,
 *   scene: () => scene().add(primitives.box({ name: "player" }))
 * });
 * game.start();
 * void game.ready().then(() => console.log(game.session.state)); // "playing"
 * ```
 */
export function createGameImpl<TCue extends string, TEvent extends string>(
  options: Prd09CreateGameOptions<TCue, TEvent>
): Prd09Game<TCue, TEvent> {
  return createGameImplWithPhysicsWorldAccess(v5PhysicsWorldAccess, createGameAppWithPhysicsWorldAccess, bindings, options);
}

export * from "./shared.js";
