/**
 * Internal: whether an app currently refuses synchronous `advance()` / `step()` because a frame submission is in flight
 * (`stepAsync()` pending, or an opted-in asynchronous frame). A game runtime's own rAF loop reads this to skip that
 * loop frame instead of throwing "frame submission is pending" from its frame emitter. Not part of the public API.
 */
const pendingProbes = new WeakMap<object, () => boolean>();

export function registerFrameSubmissionPending(app: object, probe: () => boolean): void {
  pendingProbes.set(app, probe);
}

const DEFERRED_REAL_APP = Symbol.for("a3d.deferredRealApp");

export function frameSubmissionPending(app: object): boolean {
  const direct = pendingProbes.get(app);
  if (direct) return direct() === true;
  const inner = (app as Record<symbol, (() => object | undefined) | undefined>)[DEFERRED_REAL_APP]?.();
  return inner ? pendingProbes.get(inner)?.() === true : false;
}
