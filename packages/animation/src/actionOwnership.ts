import type { AnimationAction } from "./AnimationAction.js";
import type { AnimationMixer } from "./AnimationMixer.js";
import type { AnimationObjectGroupLike, PropertyBindingNode } from "./PropertyBinding.js";

/**
 * What an action can be bound to: one object (and the named objects below it) or a group of
 * objects that share the same animation.
 *
 * @example
 * const root: AnimationActionRoot = { name: "door", angle: 0 };
 */
export type AnimationActionRoot = PropertyBindingNode | AnimationObjectGroupLike;

/** Which mixer registered an action, and the root the action was requested for. */
export const actionOwnership = new WeakMap<AnimationAction, { readonly mixer: AnimationMixer; readonly root: AnimationActionRoot | undefined }>();
