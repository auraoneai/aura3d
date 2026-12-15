/** Captures the actual draw values, including material-instance overrides. */
export interface MotionHook {
  snapshot(read: (name: string) => unknown): (position: readonly number[]) => readonly number[];
}
export const motionHookBySpec = new WeakMap<object, MotionHook>();
