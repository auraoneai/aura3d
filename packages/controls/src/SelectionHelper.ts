import type { SelectionBox, SelectionBoxMarquee } from "./SelectionBox";

export interface SelectionHelperOptions {
  /** Defaults to the current document. Use the canvas ownerDocument in frames. */
  readonly document?: Document;
  readonly className?: string;
  readonly border?: string;
  readonly background?: string;
  readonly zIndex?: number;
}

/** Optional viewport overlay. The SelectionBox retains ownership of its input connection. */
export class SelectionHelper {
  readonly element: HTMLDivElement;
  private readonly unsubscribe: () => void;

  constructor(box: SelectionBox, options: SelectionHelperOptions = {}) {
    const doc = options.document ?? document;
    const element = this.element = doc.createElement("div");
    element.className = options.className ?? "aura-selection-marquee";
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "fixed", pointerEvents: "none", boxSizing: "border-box", margin: "0",
      border: options.border ?? "1px solid #509aff", background: options.background ?? "rgba(80,154,255,0.15)",
      zIndex: String(options.zIndex ?? 2147483647)
    });
    const update = (marquee: SelectionBoxMarquee | null): void => {
      if (!marquee) { element.remove(); return; }
      const { start, end } = marquee;
      Object.assign(element.style, {
        left: Math.min(start.x, end.x) + "px", top: Math.min(start.y, end.y) + "px",
        width: Math.abs(end.x - start.x) + "px", height: Math.abs(end.y - start.y) + "px"
      });
      if (!element.parentNode) doc.body.appendChild(element);
    };
    update(box.marquee);
    this.unsubscribe = box.subscribe(() => update(box.marquee));
  }

  dispose(): void {
    this.unsubscribe();
    this.element.remove();
  }
}
