/**
 * §6.7 GameFxLayer backend B ("particle-pass") — every `burst`/`trail` forwards
 * to C-20 `app.effects`. The 10 GameFxKind names are a prefix of AuraVfxKind,
 * so no mapping table is needed. Trail takes a node id (C-24) or a tweenable
 * node carrying `id`.
 */
import type { GameFxKind, GameFxLayerLike, Vec3Like } from "./Juice.js";
import type { TweenableNode } from "./tween.js";

/**
 * The burst and trail calls of the engine's effects system that {@link createFxParticlePass} forwards to.
 * `app.effects` satisfies it.
 */
export interface FxPassEffects {
  burst(kind: GameFxKind, position: Vec3Like, options?: { count?: number; speed?: number; color?: string; normal?: Vec3Like; seed?: number }): unknown;
  trail(target: string | { node: string }, options: { width: number; life: number; color?: string }): { stop(): void };
  readonly liveCount: number;
}

/** A particle layer backed by the engine's GPU particle effects. Unlike the primitive pool, it can draw trails. */
export interface FxParticlePass extends GameFxLayerLike {
  /**
   * Start a ribbon trail behind a node, given by id or by a handle that carries `id`. `width` is in world units and
   * `life` in seconds. Call `stop()` on the result to end it.
   */
  trail(target: string | (TweenableNode & { readonly id: string }), options: { width: number; life: number; color?: string }): { stop(): void };
  readonly backend: "particle-pass";
}

/**
 * Wraps the engine's effects system as a game particle layer, for games that want `app.effects` behind the same
 * `burst` and `trail` calls as `game.fx`. It only forwards calls: no state, nothing to dispose.
 * @example
 * ```ts
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { createFxParticlePass } from "@aura3d/engine/game";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })) });
 * if (app.effects) {
 *   const fx = createFxParticlePass(app.effects);
 *   fx.burst("spark", [0, 1, 0], { count: 24 });
 *   const trail = fx.trail("crate", { width: 0.1, life: 0.4 });
 *   trail.stop();
 * }
 * ```
 */
export function createFxParticlePass(effects: FxPassEffects): FxParticlePass {
  return {
    backend: "particle-pass",
    get liveCount() {
      return effects.liveCount;
    },
    burst(kind, position, options) {
      effects.burst(kind, position, options);
    },
    trail(target, options) {
      const ref = typeof target === "string" ? target : { node: target.id };
      return effects.trail(ref, options);
    }
  };
}
