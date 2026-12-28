/**
 * §6.2 context loss (PRD-09 1763): subscribe to `app.onDeviceLost` → pause the
 * session with reason `context-lost`, hide the HUD, show the ContextLost menu;
 * `onDeviceRestored` → close the menu, stay paused until the player resumes.
 * After 3 s without restore, the screen offers Reload. The shell never
 * attaches its own canvas listeners — the engine owns `webglcontextlost`
 * behind `onDeviceLost` (WebGL2Device.ts:444); WebGPU `device.lost` wiring is
 * request Q-11-2 (PRD 11).
 */
import type { HudDocument } from "../hud/dom.js";
import { createContextLostScreen } from "./screens/ContextLost.js";

/**
 * The two subscriptions {@link wireContextLoss} needs. Each returns an unsubscribe function. An app from
 * `createAuraApp` satisfies it.
 */
export interface DeviceLossApp {
  onDeviceLost(cb: () => void): () => void;
  onDeviceRestored(cb: () => void): () => void;
}

/** What {@link wireContextLoss} calls on your game when the graphics device is lost and restored. */
export interface ContextLossSink {
  pause(reason: "context-lost"): void;
  hideHud(): void;
  showHud(): void;
}

/** The live wiring returned by {@link wireContextLoss}. */
export interface ContextLossController {
  /** True between a device loss and its restoration. */
  readonly lost: boolean;
  /** Unsubscribe from the app and remove the screen. */
  dispose(): void;
}

/**
 * Handles a lost graphics device for a game: on loss it pauses with reason `"context-lost"`, hides the HUD and
 * shows a "Recovering graphics" screen that offers a Reload button after 3 seconds; on restore it hides the screen
 * and shows the HUD again, leaving the game paused for the player to resume. `mount` receives the screen element
 * once, at wiring time, to place over the canvas. `createGame` wires this for you.
 * @example
 * ```ts
 * import { createAuraApp, primitives, scene } from "@aura3d/engine";
 * import { wireContextLoss, type HudDocument } from "@aura3d/engine/game";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ name: "crate" })) });
 * const wiring = wireContextLoss(app, document as unknown as HudDocument, {
 *   pause: (reason) => console.log("paused:", reason),
 *   hideHud: () => console.log("hide hud"), showHud: () => console.log("show hud"),
 *   mount: (el) => document.body.appendChild(el as HTMLElement),
 *   onReload: () => location.reload()
 * });
 * console.log(wiring.lost); // false until the device is lost
 * ```
 */
export function wireContextLoss(
  app: DeviceLossApp,
  doc: HudDocument,
  deps: ContextLossSink & {
    mount(el: unknown): void;
    onReload?(): void;
    /** With it, the screen stays after a restore and offers a Resume button that calls this. */
    onResume?(): void;
    now?(): number;
    setTimer?(cb: () => void, ms: number): { cancel(): void };
  }
): ContextLossController {
  const screen = createContextLostScreen(doc, {
    onReload: deps.onReload,
    onResume: deps.onResume,
    now: deps.now,
    setTimer: deps.setTimer
  });
  deps.mount(screen.el);
  let lost = false;
  const offLost = app.onDeviceLost(() => {
    lost = true;
    deps.pause("context-lost");
    deps.hideHud();
    screen.show();
  });
  const offRestored = app.onDeviceRestored(() => {
    lost = false;
    if (deps.onResume) screen.showRestored();
    else screen.hide();
    // Stay paused until the player resumes (§6.2) — the HUD comes back but
    // the session keeps the `context-lost` pause until `resume("user")`.
    deps.showHud();
  });
  return {
    get lost() { return lost; },
    dispose() {
      offLost();
      offRestored();
      screen.dispose();
    }
  };
}
