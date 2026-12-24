/**
 * Options of one call to a method whose signature is published (every member of the renderer classes is part of the public
 * types). They are kept per instance and only while `run` executes, so another device or view never sees them.
 */
import type { TemporalHistory } from "../TemporalHistory";
import type { WebGPUDevice } from "../WebGPUDevice";

const velocityOnly = new WeakSet<TemporalHistory>();
const borrowingTaa = new WeakSet<WebGPUDevice>();

function during<K extends object, T>(set: WeakSet<K>, key: K, run: () => T): T {
  const outer = set.has(key);
  set.add(key);
  try { return run(); } finally { if (!outer) set.delete(key); }
}

/** `TemporalHistory.renderDeferredMotion` in `run` leaves the reactive surface undrawn: nothing this frame reads it. */
export const withoutReactiveMotion = <T>(history: TemporalHistory, run: () => T): T => during(velocityOnly, history, run);
export const readsReactiveMotion = (history: TemporalHistory): boolean => !velocityOnly.has(history);

const blurVelocity = new WeakSet<TemporalHistory>();
/**
 * `TemporalHistory.prepare` in `run` may keep the view's velocity in half floats: motion blur is its only reader. That is
 * within 0.02 pixels of its longest blur, and each of its passes moves half the memory. Previous depth does not fit.
 */
export const withBlurVelocity = <T>(history: TemporalHistory, blurOnly: boolean, run: () => T): T => blurOnly ? during(blurVelocity, history, run) : run();
export const keepsBlurVelocity = (history: TemporalHistory): boolean => blurVelocity.has(history);

/** `WebGPUDevice.executeWebGPUTaa` in `run` may return the view's history itself instead of a copy the caller releases. */
export const withBorrowedTaaResult = <T>(device: WebGPUDevice, run: () => T): T => during(borrowingTaa, device, run);
export const borrowsTaaResult = (device: WebGPUDevice): boolean => borrowingTaa.has(device);
