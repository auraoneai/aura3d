/**
 * Screen-space effects for games: a colour flash on events (`mix-blend-mode: screen`), a circular colour reveal on a
 * burst, and a speed vignette that grows with the combo multiplier. DOM only, driven by the renderer from state
 * changes; the simulation never sees any of it. The event-to-flash mapping stays with each game. Extracted from the
 * runner kit (`examples/shared/runner-kit/screen-fx.ts`) in 5.7.0.
 */

/** Peak flash opacity when the player asked for reduced motion. */
export const REDUCED_FLASH_CAP = 0.1;

/**
 * Flash strength after the reduced-motion cap ({@link REDUCED_FLASH_CAP}).
 * @example
 * ```ts
 * import { flashStrength } from "@aura3d/engine/game";
 *
 * const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 * const strength = flashStrength(0.5, reducedMotion); // 0.5, or 0.1 under reduced motion
 * console.log(strength);
 * ```
 */
export function flashStrength(strength: number, reducedMotion: boolean): number {
  return reducedMotion ? Math.min(REDUCED_FLASH_CAP, strength) : strength;
}

/**
 * Vignette opacity for a combo multiplier: 0 below x2, then a gentle 7 rad/s pulse that grows with the level up to
 * 0.5. `boost` treats the level as 4.
 * `seconds` is any running clock; it only drives the pulse.
 * @example
 * ```ts
 * import { vignetteOpacity } from "@aura3d/engine/game";
 *
 * const none = vignetteOpacity(1, false, 0); // 0: below x2 there is no vignette
 * const combo = vignetteOpacity(3, false, 0); // 0.24 at x3
 * const boosted = vignetteOpacity(1, true, 0); // 0.38: boost counts as x4
 * console.log(none, combo, boosted);
 * ```
 */
export function vignetteOpacity(multiplier: number, boost: boolean, seconds: number): number {
  if (!boost && multiplier < 2) return 0;
  const level = boost ? 4 : multiplier;
  return Math.min(0.5, 0.14 * (level - 2) + 0.1 + 0.05 * Math.sin(seconds * 7));
}

/**
 * Three fixed, click-through DOM layers over the canvas: vignette (z 7), flash (z 8) and reveal (z 9).
 * The layers are appended when it is constructed and there is no dispose method: keep one instance for the page.
 *
 * @example
 * ```ts
 * import { flashStrength, ScreenFx } from "@aura3d/engine/game";
 *
 * const fx = new ScreenFx();
 * const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 * const state = { multiplier: 3, boost: false };
 * fx.flash("#ffd36b", flashStrength(0.5, reducedMotion));
 * function frame(seconds: number): void {
 *   fx.vignette(state.multiplier, state.boost, "#ff3a8c", seconds, reducedMotion);
 * }
 * frame(performance.now() / 1000);
 * ```
 */
export class ScreenFx {
  private readonly flashEl: HTMLDivElement;
  private readonly vignetteEl: HTMLDivElement;
  private readonly revealEl: HTMLDivElement;

  /** Append the three layers to `host` (default `document.body`). */
  constructor(host: HTMLElement = document.body) {
    const layer = (z: number, css: string): HTMLDivElement => {
      const el = document.createElement("div");
      el.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:${z};opacity:0;${css}`;
      host.appendChild(el);
      return el;
    };
    this.vignetteEl = layer(7, "transition:opacity 0.25s;");
    this.flashEl = layer(8, "mix-blend-mode:screen;transition:opacity 0.35s ease-out;");
    this.revealEl = layer(9, "clip-path:circle(0% at 50% 62%);");
  }

  /** Flash `color` at `strength` opacity, then fade out over 0.35 s. Pass the strength through {@link flashStrength}. */
  flash(color: string, strength: number): void {
    this.flashEl.style.transition = "none";
    this.flashEl.style.background = color;
    this.flashEl.style.opacity = String(strength);
    requestAnimationFrame(() => {
      this.flashEl.style.transition = "opacity 0.35s ease-out";
      this.flashEl.style.opacity = "0";
    });
  }

  /** A colour disc that grows from the player's screen position over the whole frame (the burst). `instant` (reduced motion) fills the frame with a short fade instead. */
  reveal(color: string, instant = false): void {
    if (instant) {
      this.revealEl.style.transition = "opacity 0.3s ease";
      this.revealEl.style.background = color;
      this.revealEl.style.clipPath = "none";
      this.revealEl.style.opacity = "1";
      return;
    }
    this.revealEl.style.transition = "none";
    this.revealEl.style.background = color;
    this.revealEl.style.opacity = "1";
    this.revealEl.style.clipPath = "circle(0% at 50% 62%)";
    requestAnimationFrame(() => {
      this.revealEl.style.transition = "clip-path 0.65s cubic-bezier(0.45,0,0.2,1)";
      this.revealEl.style.clipPath = "circle(150% at 50% 62%)";
    });
  }

  /** Fade the reveal layer out over 0.4 s. */
  clearReveal(): void {
    this.revealEl.style.transition = "opacity 0.4s ease";
    this.revealEl.style.opacity = "0";
  }

  /** Set the combo vignette ({@link vignetteOpacity}) in `color`. `steady` (reduced motion) drops the pulse and the vignette altogether. */
  vignette(multiplier: number, boost: boolean, color: string, seconds: number, steady = false): void {
    const o = steady ? 0 : vignetteOpacity(multiplier, boost, seconds);
    this.vignetteEl.style.background = `radial-gradient(ellipse at center, transparent 52%, ${color} 135%)`;
    this.vignetteEl.style.opacity = String(o);
  }
}
