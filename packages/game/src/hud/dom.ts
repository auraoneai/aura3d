/**
 * Structural DOM subset the HUD kit renders against — satisfied by the real
 * `document`/`HTMLElement` in the browser and by a fake in node tests. No
 * `innerHTML` is written after mount (PRD-09 1758).
 */
export interface HudClassList {
  add(...names: string[]): void;
  remove(...names: string[]): void;
  toggle(name: string, force?: boolean): void;
  contains(name: string): boolean;
}

/** A rectangle in CSS pixels, as `getBoundingClientRect` returns it (only the four fields the HUD reads). */
export interface HudRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The subset of `HTMLElement` the HUD, menus and touch controls use. Real elements work at run time; because
 * `style` is typed as a plain string record, pass one with a cast (`el as unknown as HudElement`). Tests supply a
 * small fake.
 */
export interface HudElement {
  tagName: string;
  className: string;
  textContent: string | null;
  innerHTML: string;
  readonly style: Record<string, string>;
  readonly dataset: Record<string, string>;
  readonly classList: HudClassList;
  readonly children: readonly HudElement[];
  appendChild(child: HudElement): void;
  removeChild(child: HudElement): void;
  remove(): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, cb: (ev: unknown) => void): void;
  removeEventListener(type: string, cb: (ev: unknown) => void): void;
  getBoundingClientRect(): HudRect;
}

/**
 * The subset of `Document` the HUD, menus and touch controls use to create elements. Pass
 * `document as unknown as HudDocument` in a browser.
 */
export interface HudDocument {
  createElement(tag: string): HudElement;
  createTextNode(text: string): HudElement;
  body: HudElement;
}

/** Structural RAF handle — matches requestAnimationFrame/cancelAnimationFrame. */
export interface HudScheduler {
  (cb: () => void): { cancel(): void };
}

export function rafScheduler(win: { requestAnimationFrame(cb: FrameRequestCallback): number; cancelAnimationFrame(id: number): void }): HudScheduler {
  return (cb) => {
    const id = win.requestAnimationFrame(() => cb());
    return { cancel: () => win.cancelAnimationFrame(id) };
  };
}
