import { expect, it, vi } from "vitest";
import { HTMLMesh } from "../../../packages/addons/src/renderers/SpatialDOMRenderer";

it("uploads only the latest snapshot, gates UV clicks on nearest depth and disconnects the observer", async () => {
  let mutate!: () => void;
  const disconnect = vi.fn();
  class Observer {
    constructor(callback: () => void) { mutate = callback; }
    observe() {}
    disconnect = disconnect;
  }
  class Click extends Event {
    constructor(type: string, options: MouseEventInit) {
      super(type, options);
      Object.assign(this, { clientX: options.clientX, clientY: options.clientY });
    }
  }
  const button = Object.assign(new EventTarget(), { closest: () => null });
  const clicked = vi.fn();
  button.addEventListener("click", clicked);
  const pixels = [0,0];
  const context = {
    clearRect: vi.fn(),
    drawImage(image: { data: number[] }) { pixels.splice(0,2,...image.data); }
  };
  const doc = {
    defaultView: { MutationObserver: Observer, MouseEvent: Click },
    createElement: () => ({ getContext: () => context }),
    elementsFromPoint: (x: number, y: number) => x === 160 && y === 30 ? [button] : []
  };
  const source = Object.assign(new EventTarget(), {
    ownerDocument: doc, getBoundingClientRect: () => ({ left: 10, top: 5, width: 200, height: 100 }),
    contains: (node: unknown) => node === button
  });
  let color = 1;
  const panel = new HTMLMesh(source as unknown as HTMLElement, {
    nodeId: "panel", snapshot: async () => ({ data: [1,color] } as unknown as CanvasImageSource)
  });
  await panel.ready();
  expect(pixels).toEqual([1,1]);
  const revision = panel.texture.revision;
  color = 2;
  mutate();
  mutate();
  await panel.ready();
  expect(pixels).toEqual([1,2]);
  expect(panel.texture.revision).toBe(revision + 1);
  expect(panel.texture.dynamic).toBe(true);
  const hit = { nodeId: "panel", distance: 3, uv: [0.75,0.75] } as const;
  expect(panel.click([hit, { nodeId: "wall", distance: 2 }])).toBe(false);
  expect(panel.click([hit])).toBe(true);
  expect(clicked).toHaveBeenCalledTimes(1);
  expect(clicked.mock.calls[0][0]).toMatchObject({ clientX: 160, clientY: 30 });
  mutate();
  panel.dispose();
  panel.dispose();
  await panel.ready();
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(context.clearRect).toHaveBeenCalledTimes(2);
  expect(panel.texture.disposed).toBe(true);
  expect(panel.click([hit])).toBe(false);
});

it("captures styled XHTML and discards stale and post-disposal decodes", async () => {
  const frames: Array<{ src: string; finish: () => void }> = [];
  class Image {
    src = "";
    decode() {
      return new Promise<void>(finish => frames.push({ src: this.src, finish }));
    }
  }
  class Element extends EventTarget {
    style = { setProperty: (key: string, value: string) => Object.assign(this.style, { [key]: value }) };
    querySelectorAll() { return []; }
    cloneNode() { return new Element(); }
    offsetWidth = 50;
    offsetHeight = 20;
    getBoundingClientRect() { return { width: 50, height: 20 }; }
  }
  class Other {}
  let color = "red";
  const view = {
    Image, HTMLElement: Element, SVGElement: Other, HTMLInputElement: Other, HTMLTextAreaElement: Other, HTMLOptionElement: Other,
    MutationObserver: class { observe() {} disconnect() {} },
    XMLSerializer: class {
      serializeToString(node: { style: { color: string } }) {
        return `<div xmlns="http://www.w3.org/1999/xhtml" style="color:${node.style.color}">Text</div>`;
      }
    },
    getComputedStyle: () => ({ length: 1, item: () => "color", getPropertyValue: () => color })
  };
  const context = { drawImage: vi.fn(), clearRect: vi.fn() };
  const source = Object.assign(new Element(), {
    ownerDocument: { defaultView: view, createElement: () => ({ getContext: () => context }) }
  });
  const panel = new HTMLMesh(source as unknown as HTMLElement, { nodeId: "screen" });
  const initial = panel.ready();
  await Promise.resolve();
  expect(decodeURIComponent(frames[0].src)).toContain("color:red");
  color = "blue";
  source.dispatchEvent(new Event("input"));
  await Promise.resolve();
  expect(decodeURIComponent(frames[1].src)).toContain("color:blue");
  frames[1].finish();
  await panel.ready();
  frames[0].finish();
  await initial;
  expect(context.drawImage).toHaveBeenCalledWith(expect.objectContaining({ src: frames[1].src }), 0, 0, 50, 20);
  panel.invalidate();
  await Promise.resolve();
  panel.texture.dispose();
  frames[2].finish();
  await panel.ready();
  expect(context.drawImage).toHaveBeenCalledTimes(1);
});

it("routes captured gestures to visible UVs, cancels behind occluders and falls back on snapshot failure", async () => {
  class Pointer extends Event {
    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      Object.assign(this, { pointerId: init.pointerId, clientX: init.clientX, clientY: init.clientY, button: init.button });
    }
  }
  const button = Object.assign(new EventTarget(), { closest: () => null });
  const events: Event[] = [];
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "click"]) {
    button.addEventListener(type, e => events.push(e));
  }
  const disconnect = vi.fn();
  const doc = {
    defaultView: {
      MutationObserver: class { observe() {} disconnect = disconnect; },
      PointerEvent: Pointer, MouseEvent: Pointer
    },
    createElement: () => ({ getContext: () => ({ clearRect() {}, drawImage() {} }) }),
    elementsFromPoint: () => [button]
  };
  const source = Object.assign(new EventTarget(), {
    ownerDocument: doc, getBoundingClientRect: () => ({ left: 10, top: 5, width: 200, height: 100 }),
    contains: (node: unknown) => node === button
  }) as unknown as HTMLElement;
  const canvas = Object.assign(new EventTarget(), { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
  const fallback = await HTMLMesh.createSurface(source, { nodeId: "panel", snapshot: async () => { throw new Error("decode"); } });
  expect(fallback.mode).toBe("overlay");
  expect(disconnect).toHaveBeenCalledTimes(1);
  const surface = await HTMLMesh.createSurface(source, { nodeId: "panel", snapshot: async () => ({} as CanvasImageSource) });
  if (surface.mode !== "texture") throw surface.reason;
  const hit = { nodeId: "panel", distance: 7, uv: [0.625, 0.4] } as const;
  let hidden = false;
  surface.mesh.connect(canvas as unknown as HTMLElement, () => hidden ? [hit, { distance: 3 }] : [hit]);
  const send = (type: string, pointerId = 1) => canvas.dispatchEvent(new Pointer(type, { pointerId, button: 0 }));
  send("pointerdown");
  send("pointerup", 2);
  hidden = true;
  send("pointerup");
  send("pointerdown");
  expect(events.map(e => e.type)).toEqual(["pointerdown", "pointercancel"]);
  hidden = false;
  send("pointerdown");
  send("pointermove");
  send("pointerup");
  expect(events.at(-1)).toMatchObject({ type: "click", clientX: 135, clientY: 65 });
  send("pointerdown", 3);
  surface.mesh.dispose();
  expect(canvas.releasePointerCapture).toHaveBeenLastCalledWith(3);
  send("pointerup", 3);
  send("pointerdown");
  expect(events).toHaveLength(7);
});
