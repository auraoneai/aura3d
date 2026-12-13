import { describe, expect, it } from "vitest";
import { OrthographicCamera, SceneNode } from "@aura3d/scene";
import { Timer } from "../../../packages/core/src/Time";
import { NURBSCurve } from "../../../packages/math/src/curves/NURBSCurve";
import { ShapePath } from "../../../packages/math/src/curves/ShapePath";
import type { Shape } from "../../../packages/math/src/curves/Shape";
import type { Vector2 } from "../../../packages/math/src/Vector2";
import { SelectionBox } from "../../../packages/controls/src/SelectionBox";

// R187-170-373 acceptance probes for Timer (R187-328), NURBSUtils (R187-271), SelectionHelper (R187-286)
// and ShapePath fill rules (R187-350).

describe("R187-328 Timer", () => {
  class Page extends EventTarget {
    hidden = false;
    listeners = 0;
    override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners += 1; super.addEventListener(...args); }
    override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners -= 1; super.removeEventListener(...args); }
    setHidden(hidden: boolean): void { this.hidden = hidden; this.dispatchEvent(new Event("visibilitychange")); }
  }

  it("half speed over 100 ms reads 0.05 s twice, a 30 s hidden page resumes without a jump, and no listener stays", () => {
    let clock = 1000;
    const page = new Page();
    const timer = new Timer(() => clock).connect(page).setTimescale(0.5);
    expect(page.listeners).toBe(1);
    timer.update(1000);
    expect(timer.getDelta()).toBe(0);
    timer.update(1100);
    expect(timer.getDelta()).toBeCloseTo(0.05, 12);
    expect(timer.getDelta()).toBeCloseTo(0.05, 12);
    expect(timer.getElapsed()).toBeCloseTo(0.05, 12);
    page.setHidden(true);
    clock = 31_100;
    timer.update(clock);
    expect(timer.getDelta()).toBe(0);
    page.setHidden(false);
    timer.update(31_116);
    expect(timer.getDelta()).toBeCloseTo(0.008, 12);
    expect(timer.getElapsed()).toBeCloseTo(0.058, 12);
    expect(timer.getTimescale()).toBe(0.5);
    timer.connect(page);
    expect(page.listeners).toBe(1);
    timer.dispose();
    expect(page.listeners).toBe(0);
    timer.reset();
    expect(() => timer.setTimescale(-1)).toThrow(RangeError);
    expect(() => timer.update(Number.NaN)).toThrow(RangeError);
  });
});

describe("R187-271 NURBSUtils", () => {
  const { findSpan, basisFunctions, basisDerivatives, homogeneousPoint, rationalDerivatives } = NURBSCurve.utils;
  const degree = 3;
  const knots = [0, 0, 0, 0, 1, 2, 2, 3, 4, 4, 4, 4];
  const points = [
    { x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 2, z: 0, w: 2 }, { x: 2, y: -1, z: 1, w: 0.5 }, { x: 3, y: 3, z: 0, w: 1 },
    { x: 4, y: 0, z: -1, w: 3 }, { x: 5, y: 1, z: 2, w: 1 }, { x: 6, y: 0, z: 0, w: 1 }, { x: 7, y: 2, z: 1, w: 1 }
  ];

  it("finds spans at repeated knots and both endpoints", () => {
    expect(findSpan(degree, 0, knots)).toBe(3);
    expect(findSpan(degree, 0.5, knots)).toBe(3);
    expect(findSpan(degree, 1, knots)).toBe(4);
    expect(findSpan(degree, 2, knots)).toBe(6);
    expect(findSpan(degree, 2.999, knots)).toBe(6);
    expect(findSpan(degree, 3, knots)).toBe(7);
    expect(findSpan(degree, 4, knots)).toBe(7);
    expect(() => findSpan(degree, 4.1, knots)).toThrow(RangeError);
    expect(() => findSpan(degree, 1, [0, 1, 0.5, 2, 3, 4, 5, 6])).toThrow(RangeError);
    expect(() => basisFunctions(5, 2, degree, knots)).toThrow(RangeError);
  });

  it("basis values sum to one within 1e-10 and first derivatives to zero within 1e-8", () => {
    for (let i = 0; i <= 400; i += 1) {
      const u = (4 * i) / 400, span = findSpan(degree, u, knots);
      const values = basisFunctions(span, u, degree, knots);
      expect(Math.abs(values.reduce((sum, value) => sum + value, 0) - 1)).toBeLessThan(1e-10);
      for (const value of values) expect(value).toBeGreaterThanOrEqual(-1e-15);
      const ders = basisDerivatives(span, u, degree, 2, knots);
      expect(Math.abs(ders[1]!.reduce((sum, value) => sum + value, 0))).toBeLessThan(1e-8);
      expect(Math.abs(ders[2]!.reduce((sum, value) => sum + value, 0))).toBeLessThan(1e-8);
      // Central finite difference of the basis values in the same span.
      const h = 1e-6;
      if (u - h >= knots[span]! && u + h < knots[span + 1]!) {
        const ahead = basisFunctions(span, u + h, degree, knots), behind = basisFunctions(span, u - h, degree, knots);
        ders[1]!.forEach((value, j) => expect(value).toBeCloseTo((ahead[j]! - behind[j]!) / (2 * h), 5));
      }
    }
  });

  it("homogeneous points and rational derivatives agree with NURBSCurve in knot units", () => {
    const curve = new NURBSCurve(degree, knots, points);
    for (const u of [0, 0.3, 1, 1.7, 2, 2.5, 3.2, 4]) {
      const h = homogeneousPoint(degree, knots, points, u);
      const t = u / 4;
      const expected = curve.getDerivatives(t, 2);
      expect(h.x / h.w).toBeCloseTo(expected[0]!.x, 10);
      expect(h.y / h.w).toBeCloseTo(expected[0]!.y, 10);
      const ders = rationalDerivatives(degree, knots, points, u, 2);
      for (let k = 0; k <= 2; k += 1) {
        // NURBSCurve differentiates with respect to the normalized parameter: d/dt = 4 d/du.
        const scale = 4 ** k;
        expect(ders[k]!.x * scale).toBeCloseTo(expected[k]!.x, 7);
        expect(ders[k]!.y * scale).toBeCloseTo(expected[k]!.y, 7);
        expect(ders[k]!.z * scale).toBeCloseTo(expected[k]!.z, 7);
      }
    }
  });
});

describe("R187-286 SelectionHelper", () => {
  class Surface extends EventTarget {
    readonly captured = new Set<number>();
    readonly style = { touchAction: "" };
    readonly width = 400; readonly height = 400;
    readonly clientWidth = 200; readonly clientHeight = 200; readonly offsetWidth = 200; readonly offsetHeight = 200;
    readonly clientLeft = 0; readonly clientTop = 0;
    setPointerCapture(id: number): void { this.captured.add(id); }
    hasPointerCapture(id: number): boolean { return this.captured.has(id); }
    releasePointerCapture(id: number): void { this.captured.delete(id); }
    // A page scrolled by (30, 70): the canvas's client rectangle moves while the overlay stays in client pixels.
    getBoundingClientRect(): DOMRect { return { left: 100 - 30, top: 50 - 70, width: 200, height: 200 } as DOMRect; }
    pointer(type: string, x: number, y: number, buttons = 1): void {
      const event = new Event(type, { cancelable: true });
      Object.assign(event, { pointerId: 1, clientX: x, clientY: y, pointerType: "mouse", button: 0, buttons, isPrimary: true });
      this.dispatchEvent(event);
    }
  }
  interface FakeView { className: string; removed: boolean; style: Record<string, string> & { setProperty(name: string, value: string): void }; remove(): void }
  const fakeDocument = () => {
    const children: FakeView[] = [];
    return {
      children,
      body: { appendChild: (view: FakeView) => { children.push(view); return view; } },
      createElement: () => {
        const view: FakeView = {
          className: "", removed: false,
          style: Object.assign(Object.create(null) as Record<string, string>, { setProperty(this: Record<string, string>, name: string, value: string) { this[name] = value; } }) as FakeView["style"],
          remove() { this.removed = true; children.splice(children.indexOf(this), 1); }
        };
        return view;
      }
    };
  };

  it("draws the client-pixel rectangle in every drag direction and leaves no overlay node on release or blur", () => {
    const cam = new OrthographicCamera({ left: -4, right: 4, bottom: -4, top: 4, near: 0.1, far: 30 });
    cam.transform.setPosition(0, 0, 10);
    const selection = new SelectionBox(cam, new SceneNode());
    const surface = new Surface();
    const window = new EventTarget();
    selection.connect(surface as unknown as HTMLElement, { blurTarget: window });
    const doc = fakeDocument();
    const hide = selection.showMarquee({ document: doc as never, style: { border: "1px solid red" } });
    const start = { x: 170, y: 80 };
    for (const end of [{ x: 230, y: 150 }, { x: 110, y: 20 }, { x: 240, y: 10 }, { x: 90, y: 160 }]) {
      surface.pointer("pointerdown", start.x, start.y);
      surface.pointer("pointermove", end.x, end.y);
      expect(doc.children).toHaveLength(1);
      const view = doc.children[0]!;
      expect(view.className).toBe("selectBox");
      expect(view.style.position).toBe("fixed");
      expect(view.style.pointerEvents).toBe("none");
      expect(view.style.border).toBe("1px solid red");
      const left = parseFloat(view.style.left!), top = parseFloat(view.style.top!);
      expect(Math.abs(left - Math.min(start.x, end.x))).toBeLessThanOrEqual(1);
      expect(Math.abs(top - Math.min(start.y, end.y))).toBeLessThanOrEqual(1);
      expect(Math.abs(left + parseFloat(view.style.width!) - Math.max(start.x, end.x))).toBeLessThanOrEqual(1);
      expect(Math.abs(top + parseFloat(view.style.height!) - Math.max(start.y, end.y))).toBeLessThanOrEqual(1);
      surface.pointer("pointerup", end.x, end.y, 0);
      expect(doc.children).toHaveLength(0);
    }
    surface.pointer("pointerdown", start.x, start.y);
    surface.pointer("pointermove", 200, 120);
    expect(doc.children).toHaveLength(1);
    window.dispatchEvent(new Event("blur"));
    expect(doc.children).toHaveLength(0);
    surface.pointer("pointerdown", start.x, start.y);
    surface.pointer("pointermove", 200, 120);
    hide();
    expect(doc.children).toHaveLength(0);
    surface.pointer("pointermove", 210, 130);
    expect(doc.children).toHaveLength(0);
    selection.dispose();
  });
});

describe("R187-350 ShapePath fill rules", () => {
  const ringArea = (points: readonly Vector2[]): number => Math.abs(points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + a.x * b.y - b.x * a.y; }, 0) / 2);
  const filled = (shape: Shape): number => ringArea(shape.getPoints()) - shape.holes.reduce((sum, hole) => sum + ringArea(hole.getPoints()), 0);
  const square = (path: ShapePath, x: number, y: number, size: number, clockwise: boolean): void => {
    if (clockwise) path.moveTo(x, y).lineTo(x, y + size).lineTo(x + size, y + size).lineTo(x + size, y).lineTo(x, y);
    else path.moveTo(x, y).lineTo(x + size, y).lineTo(x + size, y + size).lineTo(x, y + size).lineTo(x, y);
  };

  it("nested clockwise 4x4 and 2x2 rings fill 16 under nonzero and 12 under evenodd; reversed, concave and island cases", () => {
    const nested = new ShapePath();
    square(nested, 0, 0, 4, true);
    square(nested, 1, 1, 2, true);
    expect(nested.toShapes({ fillRule: "nonzero" }).map(filled)).toEqual([16]);
    expect(nested.toShapes({ fillRule: "evenodd" }).map(filled)).toEqual([12]);
    expect(nested.toShapes()).toHaveLength(2);

    const reversed = new ShapePath();
    square(reversed, 0, 0, 4, true);
    square(reversed, 1, 1, 2, false);
    expect(reversed.toShapes({ fillRule: "nonzero" }).map(filled)).toEqual([12]);
    expect(reversed.toShapes({ fillRule: "evenodd" }).map(filled)).toEqual([12]);

    // A concave U-shaped outline with a hole in one arm: the bounds centre lies outside the outline.
    const concave = new ShapePath();
    concave.moveTo(0, 0).lineTo(0, 6).lineTo(2, 6).lineTo(2, 2).lineTo(4, 2).lineTo(4, 6).lineTo(6, 6).lineTo(6, 0).lineTo(0, 0);
    square(concave, 0.5, 3, 1, true);
    expect(concave.toShapes({ fillRule: "evenodd" }).map(filled)).toEqual([28 - 1]);
    expect(concave.toShapes({ fillRule: "nonzero" }).map(filled)).toEqual([28]);

    // An island inside a hole inside an outline under evenodd: two shapes, 64 - 16 and 4.
    const island = new ShapePath();
    square(island, 0, 0, 8, true);
    square(island, 2, 2, 4, true);
    square(island, 3, 3, 2, true);
    expect(island.toShapes({ fillRule: "evenodd" }).map(filled).sort((a, b) => b - a)).toEqual([48, 4]);
    expect(island.toShapes({ fillRule: "nonzero" }).map(filled)).toEqual([64]);
  });
});
