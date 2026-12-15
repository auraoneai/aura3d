import type { AnimationClipEvent } from "@aura3d/animation";
import {
  AnimationController as _AnimationController,
  createAnimationController as _createAnimationController
} from "./AnimationController.js";

export type AnimationController<
  TClipId extends string = string,
  TEvent extends AnimationClipEvent = AnimationClipEvent
> = _AnimationController<TClipId, TEvent>;
export const AnimationController: typeof _AnimationController = _AnimationController;
export const createAnimationController = _createAnimationController;
