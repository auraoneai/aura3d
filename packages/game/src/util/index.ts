/**
 * @aura3d/game/util subpath (prd09). Shared helpers for routes and the
 * package itself; seeded RNG/ease/tween land with the juice PR.
 */

/**
 * Clamp a finite number to the session timescale range [0, 4]; NaN throws.
 * Throws `GAME_TIMESCALE_NAN` for NaN and for positive or negative infinity.
 * @example
 * ```ts
 * import { clampTimeScale } from "@aura3d/engine/game/util";
 *
 * const slider = document.querySelector<HTMLInputElement>("#speed")!;
 * const scale = clampTimeScale(Number(slider.value) || 1); // 9 becomes 4, -1 becomes 0
 * console.log(scale);
 * ```
 */
export function clampTimeScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    throw new Error(`GAME_TIMESCALE_NAN: clampTimeScale(${String(scale)}) requires a finite number.`);
  }
  return Math.min(4, Math.max(0, scale));
}

/**
 * Monotonic seconds, falling back to Date.now()/1000 outside perf contexts.
 * With `performance.now` the value counts from page load; the fallback counts from the Unix epoch. Use it for
 * differences between two readings, not as a date.
 * @example
 * ```ts
 * import { nowSeconds } from "@aura3d/engine/game/util";
 *
 * let last = nowSeconds();
 * function frame(): void {
 *   const now = nowSeconds();
 *   const realDt = now - last; // seconds since the previous frame
 *   last = now;
 *   console.log(realDt);
 * }
 * frame();
 * ```
 */
export function nowSeconds(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now() / 1000;
  }
  return Date.now() / 1000;
}
