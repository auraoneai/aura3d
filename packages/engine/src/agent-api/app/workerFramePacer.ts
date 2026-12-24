/**
 * When a render worker draws.
 *
 * A browser takes the picture of an offscreen canvas once per refresh: at the end of the worker's display callback when the
 * frame was drawn there, at the start of the next refresh when it was drawn in between. So a frame belongs in the callback,
 * with two exceptions:
 *
 * - Frames whose script takes most of a refresh. Chrome withholds the callback of a refresh while a picture of the canvas is
 *   still on its way to the screen, which is so after every frame that ended just past that refresh, and the worker would
 *   idle until the one after it. The next frame is drawn at once instead, and each later one as soon as the last picture was
 *   taken.
 * - A GPU that falls behind. A page's loop is held back by the compositor then, a worker's is not: its frames would queue on
 *   the GPU in front of the page's own, so fewer reach the screen and input waits longer. Two unfinished frames are no sign
 *   of that (finished ones go unreported while script runs); one that has waited for two refreshes is.
 */
export interface WorkerFramePacerHost {
  now(): number;
  requestFrame(callback: (time: number) => void): number;
  cancelFrame(handle: number): void;
  /** Runs `task` after the messages and callbacks that are already waiting. */
  defer(task: () => void): void;
  /** Runs `task` after so many milliseconds. */
  delay(task: () => void, ms: number): void;
  /** The device that draws. Frames of a lost or replaced one may never report back, so they are forgotten with it. */
  device?(): object | undefined;
}

export interface WorkerFramePacer {
  /** Calls `draw` once with the time of its refresh, when the next frame may be drawn. The handle is never zero. */
  request(draw: (time: number) => void): number;
  cancel(handle: number): void;
  /** A frame starts now. */
  begin(): void;
  /** The frame has been submitted; `finished` settles when the GPU is done with it. */
  end(finished?: Promise<unknown>): void;
}

/** How long the GPU may take to finish a frame before the next is held back while a newer one also waits. */
const MAX_GPU_WAIT_MS = 34;
/** A frame unfinished for this long is taken as never reported, so that it cannot stop the drawing. */
const LOST_GPU_FRAME_MS = 1000;
const DEFAULT_REFRESH_MS = 1000 / 60;
/** A display callback this late after its refresh is not coming. Refreshes themselves are up to two milliseconds off. */
const CALLBACK_GRACE_MS = 2.5;
/** With more of the frames than this held back the GPU sets the pace, and starting a frame early only covers a picture. */
const GPU_BOUND_SHARE = 0.1;
const HELD_WEIGHT = 0.05;
/** Weight of a new sample in the running averages. */
const SAMPLE_WEIGHT = 0.15;
/** After so many long gaps between callbacks in a row, two refreshes stay without a frame to see whether the display is slower. */
const FIRST_PROBE_AFTER = 60;

export function createWorkerFramePacer(host: WorkerFramePacerHost): WorkerFramePacer {
  const wanted = new Map<number, (time: number) => void>();
  let lastRequest = 0;
  let displayFrame = 0;
  let refreshMs = DEFAULT_REFRESH_MS;
  let longGaps = 0;
  let probeAfter = FIRST_PROBE_AFTER;
  let probe = 0;
  let callbackAt = -Infinity;
  /** Start of the current refresh, reckoned from the last callback. */
  let refreshAt = -Infinity;
  let frameTime = -Infinity;
  /** The current refresh has its frame. */
  let drawn = false;
  let inCallback = false;
  /** A frame drawn between two callbacks, whose picture the browser takes at the next one. */
  let pictureWaits = false;
  let checking = false;
  let waking = false;
  let drawStart = 0;
  let cpuMs = 0;
  const onGpu = new Set<{ readonly at: number }>();
  let device: object | undefined;
  /** Running share of the frames that the GPU held back. */
  let heldShare = 0;

  const average = (current: number, sample: number): number => current === 0 ? sample : current + (sample - current) * SAMPLE_WEIGHT;
  const followDevice = (): void => {
    const current = host.device?.();
    if (current === device) return;
    device = current;
    onGpu.clear();
  };
  const gpuBehind = (): boolean => {
    followDevice();
    const [oldest] = onGpu; // a Set keeps submission order
    const waited = onGpu.size < 2 ? 0 : host.now() - oldest!.at;
    const behind = waited > MAX_GPU_WAIT_MS && waited < LOST_GPU_FRAME_MS;
    heldShare += ((behind ? 1 : 0) - heldShare) * HELD_WEIGHT;
    return behind;
  };
  const listen = (): void => { if (!displayFrame) displayFrame = host.requestFrame(onDisplayFrame); };
  const run = (): void => {
    const requests = [...wanted.values()];
    wanted.clear();
    // Frames are timed by their refresh, as in a page's loop. A reckoned refresh can lie a little ahead of the next callback.
    frameTime = Math.max(frameTime, refreshAt);
    for (const request of requests) request(frameTime);
  };
  /** Learns the refresh interval; true while a refresh is to stay without a frame. */
  const measureRefresh = (passed: number): boolean => {
    if (probe > 0) {
      probe -= 1;
      if (probe > 0 || !(passed > 3 && passed < 200)) return probe > 0;
      // Without a picture on its way, no callback is withheld: this gap is one refresh.
      if (passed < refreshMs * 1.5) probeAfter *= 4;
      else { probeAfter = FIRST_PROBE_AFTER; refreshMs = passed; }
      return false;
    }
    if (!(passed > 3 && passed < 200)) return false;
    if (passed < refreshMs * 1.5) { longGaps = 0; refreshMs = average(refreshMs, passed); }
    else if (++longGaps >= probeAfter) { longGaps = 0; probe = 2; return true; }
    return false;
  };
  const onDisplayFrame = (time: number): void => {
    displayFrame = 0;
    const skip = measureRefresh(time - callbackAt);
    callbackAt = refreshAt = time;
    drawn = false;
    if (skip) { pictureWaits = false; listen(); return; }
    if (pictureWaits) {
      // The browser takes the picture when this callback returns, so the next frame starts behind it.
      pictureWaits = false;
      if (wanted.size) { listen(); check(true); }
    } else if (wanted.size && gpuBehind()) listen();
    else if (wanted.size) {
      inCallback = true;
      // The frame is drawn in microtasks of this callback.
      host.defer(() => { inCallback = false; });
      run();
    }
  };
  const sinceRefresh = (): number => host.now() - refreshAt;
  /** Draws outside the callback, unless this refresh has its frame or the browser still has to take a picture. */
  const check = (called = false): void => {
    if (checking) return;
    checking = true;
    const draw = (): void => {
      checking = false;
      if (!wanted.size || probe) return;
      const late = sinceRefresh() - refreshMs;
      if (pictureWaits && late < CALLBACK_GRACE_MS) { catchUp(); return; }
      pictureWaits = false;
      if ((drawn && late < 0) || gpuBehind()) return;
      if (late >= 0) refreshAt += Math.floor(sinceRefresh() / refreshMs) * refreshMs;
      run();
    };
    // Without a callback, one more turn: the browser may be about to run it.
    host.defer(called ? draw : () => host.defer(draw));
  };
  /** Sees to it that a wanted slow frame does not depend on a callback that may be withheld, unless the GPU is the limit. */
  const catchUp = (): void => {
    if (!wanted.size || !(refreshAt > 0) || cpuMs < refreshMs / 2 || heldShare > GPU_BOUND_SHARE || checking) return;
    const left = refreshMs - sinceRefresh();
    if (!pictureWaits) { if (left <= 0 || (!drawn && !inCallback)) check(); }
    else if (left + CALLBACK_GRACE_MS <= 0) check();
    else if (!waking) {
      waking = true;
      host.delay(() => { waking = false; catchUp(); }, left + CALLBACK_GRACE_MS + 0.1);
    }
  };
  return {
    request(callback) {
      wanted.set(++lastRequest, callback);
      listen();
      catchUp();
      return lastRequest;
    },
    cancel(handle) {
      wanted.delete(handle);
      if (wanted.size || !displayFrame) return;
      host.cancelFrame(displayFrame);
      displayFrame = 0;
    },
    begin() {
      drawStart = host.now();
      drawn = true;
    },
    end(finished) {
      cpuMs = average(cpuMs, host.now() - drawStart);
      if (!inCallback) pictureWaits = true;
      catchUp();
      if (!finished) return;
      followDevice();
      const frame = { at: host.now() };
      onGpu.add(frame);
      const done = (): void => { onGpu.delete(frame); };
      finished.then(done, done);
    }
  };
}

/** Tasks that run behind what is already queued; unlike timers they are not held back for 4 ms. */
export function createTaskQueue(): { defer(task: () => void): void; close(): void } {
  const tasks: (() => void)[] = [];
  const next = (): void => tasks.shift()?.();
  const { scheduler } = globalThis as { scheduler?: { postTask?(task: () => void): Promise<void> } };
  let channel: MessageChannel | undefined;
  let closed = false;
  return {
    defer(task) {
      if (closed) return;
      tasks.push(task);
      // A message to oneself still travels through another thread, which costs up to a millisecond.
      if (typeof scheduler?.postTask === "function") { void scheduler.postTask(next); return; }
      if (!channel) {
        channel = new MessageChannel();
        channel.port1.onmessage = next;
      }
      channel.port2.postMessage(0);
    },
    close() {
      closed = true;
      tasks.length = 0;
      channel?.port1.close();
    }
  };
}
