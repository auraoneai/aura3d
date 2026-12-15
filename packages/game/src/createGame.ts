/** Legacy C-24 implementation binding. The core accepts entry-owned dependencies. */
import { createGameApp, StubTimeController, createGameAudio } from "@aura3d/engine";
import { normalizeSceneSnapshot } from "@aura3d/engine/v5/internal";
import { bindFeelSound } from "@aura3d/engine/lanes";
import {
  createGameImplWithGameApp,
  createGameImplWithPhysicsWorldAccess as createGameCoreWithPhysicsWorldAccess,
  type GameAppWithPhysicsWorldAccess,
  type GamePhysicsWorldAccess,
  type Prd09CreateGameOptions,
  type Prd09Game
} from "./createGameCore";

export type { GameAppWithPhysicsWorldAccess, GameImplementationBindings, GamePhysicsWorldAccess, Prd09CreateGameOptions, Prd09Game } from "./createGameCore";

const bindings = { normalizeSceneSnapshot, StubTimeController, createGameAudio, bindFeelSound };

/**
 * The real game runtime behind `createGame`, called directly: no feature-flag check and no fallback. Same options
 * and same returned game. Prefer `createGame`; use this in a test or tool that must not depend on flag state.
 * @example
 * ```ts
 * import { primitives, scene } from "@aura3d/engine";
 * import { createGameImpl } from "@aura3d/engine/game";
 *
 * const game = createGameImpl({
 *   id: "arena", target: document.querySelector("canvas")!,
 *   scene: () => scene().add(primitives.box({ name: "player" }))
 * });
 * game.start();
 * void game.ready().then(() => console.log(game.session.state)); // "playing"
 * ```
 */
export function createGameImpl<TCue extends string, TEvent extends string>(options: Prd09CreateGameOptions<TCue, TEvent>): Prd09Game<TCue, TEvent> {
  return createGameImplWithGameApp(createGameApp, bindings, options);
}

export function createGameImplWithPhysicsWorldAccess<TAccess extends GamePhysicsWorldAccess, TCue extends string, TEvent extends string>(
  access: TAccess,
  createGameAppWithAccess: GameAppWithPhysicsWorldAccess<TAccess>,
  options: Prd09CreateGameOptions<TCue, TEvent>
): Prd09Game<TCue, TEvent> {
  return createGameCoreWithPhysicsWorldAccess(access, createGameAppWithAccess, bindings, options);
}
