/**
 * session/lifecycle.ts — PRD-09 day-0.
 *
 * Pause/resume hooks bound to the document lifecycle (§7.3):
 *  - `visibilitychange` hidden → `pause("visibility")` + `sound.suspend()`
 *  - `pagehide` persisted → suspend only; non-persisted → dispose audio
 *  - `pageshow` persisted → re-arm audio unlock + pause menu
 *  - pause keys (Escape/KeyP) → `pause("user")` / release
 *  - gamepad standard-mapping button 9 (start) polled through the gamepad API
 * Returns a disposer.
 */

import type { GameSessionImpl } from "./GameSession";

export interface LifecycleSound {
  suspend(): void;
  dispose(): void;
  unlock?(): void;
}

export interface LifecycleOptions {
  readonly session: GameSessionImpl;
  readonly sound?: LifecycleSound;
  readonly doc?: Document;
  readonly pauseKeys?: readonly string[];
  readonly gamepadButton?: number;
  /** Default: navigator.getGamepads(). Injectable for tests. */
  readonly getGamepads?: () => readonly (Gamepad | null)[];
  /** Default: requestAnimationFrame polling; injectable for tests. */
  readonly onPoll?: (cb: () => void) => number;
  readonly cancelPoll?: (id: number) => void;
}

const DEFAULT_PAUSE_KEYS = ["Escape", "KeyP"] as const;

/**
 * Connects a session to the page: it pauses with reason `visibility` when the tab is hidden and releases that when
 * it returns, toggles a `user` pause on the pause keys (default Escape and P, matched by `KeyboardEvent.code`) and
 * on gamepad button 9 (Start), suspends the sound when the page is hidden and disposes it when the page unloads,
 * and pauses with reason `menu` when the page comes back from the back-forward cache. Returns a function that
 * removes every listener. `createGame` attaches this for you; outside a browser it attaches nothing.
 * @example
 * ```ts
 * import { attachSessionLifecycle, GameSessionImpl } from "@aura3d/engine/game";
 *
 * const session = new GameSessionImpl({ seed: 1 });
 * session.transition("loading");
 * session.transition("playing");
 * const detach = attachSessionLifecycle({ session, pauseKeys: ["Escape", "KeyP", "Pause"] });
 * session.on("pause", () => console.log("paused:", session.pauseReasons));
 * window.addEventListener("pagehide", () => detach());
 * ```
 */
export function attachSessionLifecycle(options: LifecycleOptions): () => void {
  const { session, sound } = options;
  const doc = options.doc ?? (typeof document !== "undefined" ? document : undefined);
  const pauseKeys = options.pauseKeys ?? DEFAULT_PAUSE_KEYS;
  const buttonIndex = options.gamepadButton ?? 9;
  const disposers: Array<() => void> = [];

  if (doc !== undefined) {
    const onVisibility = () => {
      if (doc.visibilityState === "hidden") {
        session.pause("visibility");
        sound?.suspend();
      } else {
        session.releasePause("visibility");
      }
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if ((e as PageTransitionEvent).persisted) {
        sound?.suspend();
      } else {
        sound?.dispose();
      }
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if ((e as PageTransitionEvent).persisted) {
        sound?.unlock?.();
        session.pause("menu");
      }
    };
    doc.addEventListener("visibilitychange", onVisibility);
    disposers.push(() => doc.removeEventListener("visibilitychange", onVisibility));
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onPageHide as EventListener);
      window.addEventListener("pageshow", onPageShow as EventListener);
      disposers.push(() => {
        window.removeEventListener("pagehide", onPageHide as EventListener);
        window.removeEventListener("pageshow", onPageShow as EventListener);
      });
    }
  }

  if (typeof window !== "undefined") {
    const onKey = (e: KeyboardEvent) => {
      const code = (e as KeyboardEvent).code ?? (e as KeyboardEvent).key;
      if (!pauseKeys.includes(code)) return;
      if (session.state === "paused") session.releasePause("user");
      else session.pause("user");
    };
    window.addEventListener("keydown", onKey);
    disposers.push(() => window.removeEventListener("keydown", onKey));

    const hasInjectedGamepads = options.getGamepads !== undefined;
    const getGamepads =
      options.getGamepads ??
      (() => {
        try {
          return typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
        } catch {
          return [];
        }
      });
    const schedulePoll =
      options.onPoll ??
      ((cb: () => void) =>
        typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16) as unknown as number);
    const cancelPoll = options.cancelPoll ?? ((id: number) => cancelAnimationFrame(id));

    let prevPressed = false;
    let pollId = 0;
    let hasConnectedGamepad = hasInjectedGamepads;
    let initialCheckPending = !hasInjectedGamepads;

    const poll = () => {
      pollId = 0;
      if (!hasConnectedGamepad && !initialCheckPending) {
        return;
      }
      if (initialCheckPending) {
        initialCheckPending = false;
        // Avoid calling navigator.getGamepads() at 120Hz on mobile Safari when
        // no gamepadconnected event has fired; check once only if already present.
        if (!hasConnectedGamepad) {
          return;
        }
      }
      let pressed = false;
      let anyConnected = false;
      try {
        for (const pad of getGamepads()) {
          if (pad && pad.connected !== false) {
            anyConnected = true;
            if (pad.buttons?.[buttonIndex]?.pressed) pressed = true;
          }
        }
      } catch {
        /* gamepad polling unsupported */
      }
      if (pressed && !prevPressed) {
        if (session.state === "paused") session.releasePause("user");
        else session.pause("user");
      }
      prevPressed = pressed;
      if (!hasInjectedGamepads && !anyConnected) {
        hasConnectedGamepad = false;
        return;
      }
      pollId = schedulePoll(poll);
    };

    const onGamepadConnected = () => {
      hasConnectedGamepad = true;
      if (pollId === 0) {
        pollId = schedulePoll(poll);
      }
    };
    const onGamepadDisconnected = () => {
      try {
        let stillConnected = false;
        for (const pad of getGamepads()) {
          if (pad && pad.connected !== false) { stillConnected = true; break; }
        }
        hasConnectedGamepad = hasInjectedGamepads || stillConnected;
      } catch {
        hasConnectedGamepad = hasInjectedGamepads;
      }
      if (!hasConnectedGamepad && pollId !== 0) {
        cancelPoll(pollId);
        pollId = 0;
      }
    };
    window.addEventListener("gamepadconnected", onGamepadConnected);
    window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
    pollId = schedulePoll(poll);
    disposers.push(() => {
      window.removeEventListener("gamepadconnected", onGamepadConnected);
      window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
      if (pollId !== 0) {
        cancelPoll(pollId);
        pollId = 0;
      }
    });
  }

  return () => {
    for (const dispose of disposers) dispose();
  };
}
