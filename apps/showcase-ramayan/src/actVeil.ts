/**
 * Covers the change of act. The canvas is black from the moment a new scene is mounted until its first frame, 0.8 s on a fast
 * machine: bright valley, black, forest is a full-screen flash. A flat tone between the two worlds stands in for it, and
 * then clears slowly.
 */
import type { AuraApp } from "@aura3d/engine";

export const VEIL_COLOR = "#66706a", CLEAR_SECONDS = 0.6;

export class ActVeil {
  private readonly el: HTMLDivElement;
  private turn = 0;

  constructor(host: HTMLElement = document.body) {
    this.el = document.createElement("div");
    // Over the canvas, under the HUD.
    this.el.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:6;opacity:0;background:${VEIL_COLOR};`;
    host.appendChild(this.el);
  }

  /** Call right before `setScene`. `settled` waits for the frames to draw behind the veil. */
  cover(app: Pick<AuraApp, "ready">, settled: () => Promise<void> = twoFrames): void {
    const turn = ++this.turn, { style } = this.el;
    style.transition = "none";
    style.opacity = "1";
    const clear = (): void => {
      if (turn !== this.turn) return;
      style.transition = `opacity ${CLEAR_SECONDS}s linear`;
      style.opacity = "0";
    };
    // A microtask later the mount of the new scene is under way, and `ready` waits for that one.
    void Promise.resolve().then(() => app.ready()).then(settled).then(clear, clear);
  }

  dispose(): void { this.turn++; this.el.remove(); }
}

const twoFrames = (): Promise<void> => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); });
