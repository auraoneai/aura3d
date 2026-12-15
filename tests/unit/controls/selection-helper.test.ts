import { expect, it } from "vitest";
import { OrthographicCamera, SceneNode } from "@aura3d/scene";
import { SelectionBox } from "../../../packages/controls/src/SelectionBox";
import { SelectionHelper } from "../../../packages/controls/src/SelectionHelper";

it("tracks a scrolled canvas in every direction and removes the overlay on release, blur and disposal", () => {
  const nodes = new Set<unknown>();
  const body = { appendChild: (node: object) => { nodes.add(node); Object.assign(node, { parentNode: body }); } };
  const doc = { body, createElement: () => ({
    style: {}, setAttribute() {}, parentNode: null,
    remove() { this.parentNode = null; nodes.delete(this); }
  }) };
  let top = 50;
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 100, top, width: 200, height: 200 }),
    setPointerCapture() {}, releasePointerCapture() {}
  });
  const send = (type: string, x: number, y: number) => canvas.dispatchEvent(Object.assign(new Event(type), {
    clientX: x, clientY: y, pointerId: 1, button: 0, buttons: 1
  }));
  const box = new SelectionBox(new OrthographicCamera({ left:-1,right:1,bottom:-1,top:1,near:0.1,far:10 }), new SceneNode());
  box.connect(canvas as unknown as HTMLElement, { blurTarget: canvas });
  const helper = new SelectionHelper(box, { document: doc as unknown as Document, background: "red" });
  for (const dx of [-40,40]) for (const dy of [-25,25]) {
    top = 50;
    send("pointerdown", 200, 150);
    top = 30;
    send("pointermove", 200 + dx, 130 + dy);
    expect(nodes.size).toBe(1);
    expect(helper.element.style).toMatchObject({
      left: dx < 0 ? "160px" : "200px", top: dy < 0 ? "105px" : "130px",
      width: "40px", height: "25px", pointerEvents: "none", position: "fixed", background: "red"
    });
    send(dx < 0 ? "blur" : "pointerup", 200 + dx, 130 + dy);
    expect(nodes.size).toBe(0);
  }
  send("pointerdown", 200, 150);
  helper.dispose();
  send("pointermove", 220, 155);
  expect(nodes.size).toBe(0);
  expect(box.marquee).not.toBeNull();
  box.dispose();
});
