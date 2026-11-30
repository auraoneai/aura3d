/**
 * Readiness of custom post passes.
 *
 * On WebGPU a pass that carries GLSL only is drawn through WGSL generated from that GLSL, and the generated module
 * is compiled and checked asynchronously before the pass may draw. Until the check settles the pass is skipped.
 * This module lets a caller wait for that instead of guessing a number of frames: a device registers a function
 * that starts the checks of every registered pass, each running check is tracked here, and
 * {@link customPostPassProgramsSettled} resolves when none is running.
 *
 * It imports nothing from the WebGPU device or the GLSL translator, so it adds no weight to an app that never
 * creates a WebGPU device.
 */

/** Running checks, each with a test of whether the device that started it is still usable. */
const running = new Map<Promise<unknown>, () => boolean>();
const preparers = new Set<() => void>();

/**
 * Track one asynchronous program check until it settles. `alive` reports whether the device that started the check
 * is still usable; a check of a disposed or lost device is no longer waited for, so a promise such a device never
 * settles cannot hold readiness open.
 */
export function trackCustomPassProgramCheck(check: Promise<unknown>, alive: () => boolean = () => true): void {
  running.set(check, alive);
  const done = (): void => { running.delete(check); };
  check.then(done, done);
}

/**
 * Register a function that starts the program checks of every registered custom pass on one device. Returns the
 * function that removes it (call it when the device is disposed).
 */
export function registerCustomPassPreparer(prepare: () => void): () => void {
  preparers.add(prepare);
  return () => { preparers.delete(prepare); };
}

/**
 * Start the program checks of every registered custom pass on every live device, without waiting for them. Call it
 * after registering a pass so the wait for its program starts at once and not on the first frame that draws it.
 */
export function prepareCustomPostPassPrograms(): void {
  for (const prepare of [...preparers]) {
    try { prepare(); } catch { /* A device that cannot start a check reports the pass when it draws. */ }
  }
}

/**
 * Resolves when every registered custom pass has a checked program on every live device, so the next frame draws
 * each pass (or skips it for a stated reason other than a check still running). Never rejects, and never waits
 * longer than `timeoutMs` (default {@link CUSTOM_PASS_CHECK_TIMEOUT_MS}).
 */
export async function customPostPassProgramsSettled(timeoutMs: number = CUSTOM_PASS_CHECK_TIMEOUT_MS): Promise<void> {
  prepareCustomPostPassPrograms();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A check that a live device never settles must not hold `app.ready()` open for ever: after the cap the wait
  // ends and such a pass keeps reporting that its check is still running.
  const cap = new Promise<void>((resolve) => { timer = setTimeout(() => { timedOut = true; resolve(); }, timeoutMs); });
  try {
    while (!timedOut) {
      for (const [check, alive] of [...running]) if (!alive()) running.delete(check);
      if (running.size === 0) return;
      // A device can be disposed while its check is in flight: wake up for that too, then look again.
      await Promise.race([Promise.allSettled([...running.keys()]), nextDeviceChange(), cap]);
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Longest {@link customPostPassProgramsSettled} waits for running checks, in milliseconds. */
export const CUSTOM_PASS_CHECK_TIMEOUT_MS = 20_000;

const deviceChangeWaiters = new Set<() => void>();
function nextDeviceChange(): Promise<void> {
  return new Promise((resolve) => { deviceChangeWaiters.add(resolve); });
}

/**
 * Tell waiters that a device was disposed or lost, so they stop waiting for its checks.
 */
export function notifyCustomPassDeviceChange(): void {
  for (const wake of [...deviceChangeWaiters]) wake();
  deviceChangeWaiters.clear();
}
