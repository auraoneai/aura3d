import { Texture } from "@aura3d/rendering";

/** Structural subset of an exact Aura3D scene raycast hit. */
export interface HTMLMeshHit {
  readonly nodeId?: string;
  readonly distance: number;
  readonly uv?: readonly [number, number];
}

export interface HTMLMeshOptions {
  readonly nodeId: string;
  /** Fixed texture resolution. Defaults to the initial layout size in CSS pixels. */
  readonly width?: number;
  readonly height?: number;
  /** Override the SVG snapshot for controls or external resources that cannot be embedded. */
  readonly snapshot?: (element: HTMLElement) => Promise<CanvasImageSource>;
  readonly onError?: (error: unknown) => void;
}

/**
 * Bind texture to a mesh with unmodified bottom-left UVs. Keep the source
 * element laid out in the viewport for DOM hit testing. Supply all scene hits
 * to click(), including occluders. No DOM ownership is transferred.
 */
export class HTMLMesh {
  readonly texture: Texture;
  private readonly context: CanvasRenderingContext2D;
  private readonly observer: MutationObserver;
  private generation = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(readonly element: HTMLElement, private readonly options: HTMLMeshOptions) {
    const doc = element.ownerDocument;
    const view = doc.defaultView;
    if (!view || !options.nodeId) throw new Error("HTMLMesh requires a window and a mesh node ID.");
    const bounds = element.getBoundingClientRect();
    const width = options.width ?? Math.ceil(bounds.width);
    const height = options.height ?? Math.ceil(bounds.height);
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid HTMLMesh resolution.");
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("HTMLMesh requires a 2D canvas context.");
    this.context = context;
    this.texture = new Texture({ width, height, source: canvas, dynamic: true, colorSpace: "srgb", flipY: true });
    this.observer = new view.MutationObserver(this.invalidate);
    this.texture.onDispose(() => {
      this.observer.disconnect();
      element.removeEventListener("input", this.invalidate);
      element.removeEventListener("change", this.invalidate);
    });
    this.observer.observe(element, { attributes: true, childList: true, characterData: true, subtree: true });
    element.addEventListener("input", this.invalidate);
    element.addEventListener("change", this.invalidate);
    this.invalidate();
  }

  /** Await the latest scheduled snapshot. Rejects on capture or draw failure. */
  ready(): Promise<void> { return this.pending; }

  /** Schedule a fresh frame, e.g. after an external stylesheet or value change. */
  readonly invalidate = (): void => {
    if (this.texture.disposed) return;
    const id = ++this.generation;
    const current = () => !this.texture.disposed && this.generation === id;
    this.pending = Promise.resolve().then(async () => {
      if (!current()) return;
      const image = await (this.options.snapshot ?? snapshotElement)(this.element);
      if (!current()) return;
      const { width, height } = this.texture;
      this.context.clearRect(0, 0, width, height);
      this.context.drawImage(image, 0, 0, width, height);
      this.texture.recordContentChange();
    });
    void this.pending.catch(error => { if (current()) this.options.onError?.(error); });
  };

  click(hits: readonly HTMLMeshHit[]): boolean {
    if (this.texture.disposed) return false;
    let nearest: HTMLMeshHit | undefined;
    for (const hit of hits) {
      if (!Number.isFinite(hit.distance) || hit.distance < 0) continue;
      if (!nearest || hit.distance < nearest.distance) nearest = hit;
    }
    if (!nearest || nearest.nodeId !== this.options.nodeId || !nearest.uv) return false;
    const [u, v] = nearest.uv;
    if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return false;
    const rect = this.element.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const x = rect.left + Math.min(u, 1 - 1e-7) * rect.width;
    const y = rect.top + Math.min(1 - v, 1 - 1e-7) * rect.height;
    const doc = this.element.ownerDocument;
    const target = doc.elementsFromPoint(x, y).find(node => this.element.contains(node));
    if (!target || target.closest(":disabled, [inert]") || !doc.defaultView) return false;
    target.dispatchEvent(new doc.defaultView.MouseEvent("click", {
      bubbles: true, cancelable: true, clientX: x, clientY: y, view: doc.defaultView
    }));
    return true;
  }

  dispose(): void { this.texture.dispose(); }
}

// SVG images can embed self-contained XHTML. Freeze computed styles because
// the image has no access to the source document's cascade.
async function snapshotElement(element: HTMLElement): Promise<HTMLImageElement> {
  const view = element.ownerDocument.defaultView!;
  const clone = element.cloneNode(true) as HTMLElement;
  const sources = [element, ...Array.from(element.querySelectorAll("*"))];
  const copies = [clone, ...Array.from(clone.querySelectorAll("*"))];
  sources.forEach((source, index) => {
    const copy = copies[index];
    const style = view.getComputedStyle(source);
    if (copy instanceof view.HTMLElement || copy instanceof view.SVGElement) {
      for (let i = 0; i < style.length; i++) {
        const name = style.item(i);
        copy.style.setProperty(name, style.getPropertyValue(name));
      }
    }
    if (source instanceof view.HTMLInputElement) {
      if (source.type !== "password" && source.type !== "file") copy.setAttribute("value", source.value);
      else copy.removeAttribute("value");
      copy.toggleAttribute("checked", source.checked);
    } else if (source instanceof view.HTMLTextAreaElement) copy.textContent = source.value;
    else if (source instanceof view.HTMLOptionElement) copy.toggleAttribute("selected", source.selected);
  });
  Object.assign(clone.style, { position: "relative", inset: "auto", margin: "0", transform: "none" });
  const width = element.offsetWidth, height = element.offsetHeight;
  const markup = new view.XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = new view.Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  return image;
}
