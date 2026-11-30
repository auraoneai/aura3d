import type { AnimationAction } from "./AnimationAction.js";
import type { AnimationMixer } from "./AnimationMixer.js";

/**
 * What an action can be bound to: one object (and the named objects below it in `children`), a
 * scene node, or an `AnimationObjectGroup` of objects that share the same animation.
 *
 * @example
 * import { type AnimationActionRoot } from "@aura3d/engine/animation";
 *
 * const root: AnimationActionRoot = { name: "door", angle: 0 };
 */
export type AnimationActionRoot = object;

/** Which mixer registered an action, and the root the action was requested for. */
export const actionOwnership = new WeakMap<AnimationAction, { readonly mixer: AnimationMixer; readonly root: AnimationActionRoot | undefined }>();
