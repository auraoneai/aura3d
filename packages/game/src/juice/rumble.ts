/**
 * §6.6/§7.6 rumble — thin adapter over `@aura3d/input` Haptics (already probes
 * `vibrationActuator.playEffect` and `navigator.vibrate`). Maps
 * `{ ms, strong, weak }` to the Haptics request (Haptics collapses both
 * magnitudes to one `intensity` — `strong` wins), honors the settings toggle,
 * and reports Haptics' `via` in the `juice` evidence section. `playHaptic` is
 * async while `Juice.rumble` is synchronous, so the reported `via` is the
 * probe's routing verdict (the sink `playHaptic` will actually use).
 */
import { playHaptic, probeHaptics, type GamepadRumbleActuatorLike, type NavigatorVibrateLike } from "@aura3d/input";

export interface RumbleOptions {
  readonly ms: number;
  readonly strong?: number;
  readonly weak?: number;
}

/** Overrides for {@link createRumbleDriver}; all optional. Tests inject them, and a settings screen supplies `enabled`. */
export interface RumbleDriverDeps {
  /** Object whose `vibrate` is used for phone vibration. Default the global `navigator`. */
  readonly navigatorLike?: NavigatorVibrateLike;
  /** First capable gamepad actuator (default: first getGamepads() entry's vibrationActuator). */
  readonly actuator?: () => GamepadRumbleActuatorLike | null | undefined;
  /** Settings toggle — when false, rumble is a no-op reporting `via: "none"`. */
  readonly enabled?: () => boolean;
}

/**
 * Returns a function that vibrates the first gamepad with a rumble actuator, or the phone through
 * `navigator.vibrate` when there is none. Each call returns `{ via }` naming the route chosen: `"gamepad-rumble"`,
 * `"navigator-vibrate"` or `"none"`. The vibration itself starts asynchronously and its outcome is not reported.
 * One intensity is used: `strong` if given, otherwise `weak`, otherwise 1.
 * @example
 * ```ts
 * import { createRumbleDriver } from "@aura3d/engine/game";
 *
 * const settings = { vibration: true };
 * const rumble = createRumbleDriver({ enabled: () => settings.vibration });
 * const result = rumble({ ms: 80, strong: 0.7 });
 * if (result) console.log(result.via); // "gamepad-rumble", "navigator-vibrate" or "none"
 * ```
 */
export function createRumbleDriver(deps: RumbleDriverDeps = {}) {
  const navigatorLike = deps.navigatorLike ?? (typeof navigator !== "undefined" ? (navigator as NavigatorVibrateLike) : undefined);
  const actuatorOf =
    deps.actuator ??
    (() => {
      if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return undefined;
      for (const pad of navigator.getGamepads() ?? []) {
        const act = (pad as { vibrationActuator?: GamepadRumbleActuatorLike } | null)?.vibrationActuator;
        if (act) return act;
      }
      return undefined;
    });

  return (options: RumbleOptions): { readonly via: "navigator-vibrate" | "gamepad-rumble" | "none" } | void => {
    if (deps.enabled?.() === false) return { via: "none" };
    const intensity = options.strong ?? options.weak ?? 1;
    const actuator = actuatorOf();
    const capability = probeHaptics({ navigatorLike, actuators: [actuator ?? null] });
    void playHaptic({ durationMs: options.ms, intensity }, capability, { navigatorLike, actuator });
    return { via: capability.gamepadRumble ? "gamepad-rumble" : capability.vibrate ? "navigator-vibrate" : "none" };
  };
}
