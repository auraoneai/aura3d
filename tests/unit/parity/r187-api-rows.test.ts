import { describe, expect, it } from "vitest";
import { OrthographicCamera, SceneNode } from "@aura3d/scene";
import { Timer } from "../../../packages/core/src/Time";
import { NURBSCurve } from "../../../packages/math/src/curves/NURBSCurve";
import { ShapePath } from "../../../packages/math/src/curves/ShapePath";
import type { Shape } from "../../../packages/math/src/curves/Shape";
import type { Vector2 } from "../../../packages/math/src/Vector2";
import { SelectionBox } from "../../../packages/controls/src/SelectionBox";
import { Octree } from "../../../packages/math/src/Octree";
import { Matrix4 } from "../../../packages/math/src/Matrix4";
import { Quaternion } from "../../../packages/math/src/Quaternion";
import { Vector3 } from "../../../packages/math/src/Vector3";
import { Ray } from "../../../packages/math/src/Ray";
import { Capsule } from "../../../packages/math/src/Capsule";
import { Triangle } from "../../../packages/math/src/Triangle";
import { CityInstanceAllocator, createCityPrototypes, generateRollerCoaster, generateStreetAssets } from "../../../packages/addons/src/generators/EnvironmentGenerators";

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

describe("R187-300 city street generators", () => {
  const kinds = ["lamp", "bench", "trashBin", "hydrant", "sidewalk", "streetTree", "trafficSignal"] as const;
  const path: readonly (readonly [number, number, number])[] = [[0, 0, 0], [0, 0.4, 24], [18, 1.2, 42], [40, 1.2, 50]];
  const along = (distance: number): readonly [number, number, number] => {
    let travelled = 0;
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i]!, b = path[i + 1]!, length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (distance <= travelled + length || i === path.length - 2) {
        const t = (distance - travelled) / length;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      }
      travelled += length;
    }
    return path[0]!;
  };

  it("stands all seven reference kinds on both sides of a bent road within 1 cm and keeps stable IDs", () => {
    for (const kind of kinds) {
      const single = generateStreetAssets({ seed: 3, path, spacing: 6, offset: 4, kinds: [kind] });
      single.placements.forEach((placement, index) => {
        const row = Math.floor(index / 2), centre = along((row + 0.5) * 6);
        expect(placement.kind).toBe(kind);
        expect(placement.id).toBe(`street-${row}-${index % 2 === 0 ? "left" : "right"}`);
        expect(Math.abs(placement.position[1] - centre[1])).toBeLessThanOrEqual(0.01);
        expect(Math.abs(Math.hypot(placement.position[0] - centre[0], placement.position[2] - centre[2]) - 4)).toBeLessThanOrEqual(0.01);
      });
    }
    // On a flat road with the same bend, every kind's geometry rests on the road plane: nothing below it,
    // and the lowest vertex of each kind lies on it.
    const flat = path.map(([x, , z]) => [x, 0.25, z] as const);
    for (const kind of kinds) {
      const level = generateStreetAssets({ seed: 3, path: flat, spacing: 6, offset: 4, kinds: [kind] });
      let lowest = Infinity;
      for (const part of level.parts) {
        const positions = part.geometry.positions as Float32Array;
        for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]!);
      }
      expect(Math.abs(lowest - 0.25), kind).toBeLessThanOrEqual(0.01);
      for (const placement of level.placements) expect(Math.abs(placement.position[1] - 0.25)).toBeLessThanOrEqual(0.01);
    }
    const mixed = () => generateStreetAssets({ seed: 11, path, spacing: 5, kinds: [...kinds] });
    const first = mixed(), second = mixed();
    expect(first.placements.map((p) => [p.id, p.kind])).toEqual(second.placements.map((p) => [p.id, p.kind]));
    expect(new Set(first.placements.map((p) => p.id)).size).toBe(first.placements.length);
    expect(new Set(first.placements.map((p) => p.kind))).toEqual(new Set(kinds));
    expect(() => generateStreetAssets({ path, kinds: ["mailbox" as never] })).toThrow(RangeError);
  });
});

describe("R187-274 Octree scene-graph ingestion", () => {
  type Node = { matrix?: Matrix4; layers?: number; positions?: number[]; indices?: number[]; children: Node[] };
  const random = (() => { let state = 0x2741; return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32); })();
  // A closed unit box (outward winding) so backface-culled rays hit from outside.
  const boxPositions = [-1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1, -1,-1,1, 1,-1,1, 1,1,1, -1,1,1];
  const boxIndices = [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 1,2,6, 1,6,5, 2,3,7, 2,7,6, 3,0,4, 3,4,7];
  const mesh = (layers: number, position: Vector3, scale: number): Node => ({
    layers, positions: boxPositions, indices: boxIndices, children: [],
    matrix: Matrix4.compose(position, Quaternion.fromAxisAngle(new Vector3(0.3, 1, 0.2).normalize(), random() * 3), new Vector3(scale, scale * 0.7, scale))
  });
  const worldTriangles = (node: Node, mask: number, parent = Matrix4.identity(), out: Triangle[] = []): Triangle[] => {
    const world = node.matrix ? parent.multiply(node.matrix) : parent;
    if (node.positions && ((node.layers ?? 1) & mask) !== 0) {
      for (let i = 0; i < node.indices!.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => Vector3.fromArray(node.positions!, node.indices![i + k]! * 3).transformMatrix4(world));
        out.push(new Triangle(a!, b!, c!));
      }
    }
    for (const child of node.children) worldTriangles(child, mask, world, out);
    return out;
  };
  const bruteRay = (triangles: readonly Triangle[], ray: Ray): number | false => {
    let best = Infinity;
    for (const t of triangles) { const hit = ray.intersectTriangle(t.a, t.b, t.c, true); if (hit) best = Math.min(best, hit.subtract(ray.origin).length()); }
    return best < Infinity ? best : false;
  };
  const bruteCapsule = (octree: Octree, triangles: readonly Triangle[], capsule: Capsule): number | false => {
    let moving = capsule, hit = false;
    for (let pass = 0; pass < 32; pass += 1) {
      let deepest: { normal: Vector3; depth: number } | false = false;
      for (const t of triangles) { const r = octree.triangleCapsuleIntersect(moving, t); if (r && (!deepest || r.depth > deepest.depth)) deepest = r; }
      if (!deepest) break;
      hit = true;
      if (deepest.depth <= Math.abs(capsule.radius) * 1e-12) break;
      moving = moving.translate(deepest.normal.multiplyScalar(deepest.depth));
    }
    return hit ? moving.start.subtract(capsule.start).length() : false;
  };

  it("matches brute-force ray and capsule queries after reparenting, with excluded layers never hit", () => {
    const left: Node = { matrix: Matrix4.compose(new Vector3(-4, 0, 0), Quaternion.fromAxisAngle(new Vector3(0, 1, 0), 0.7), new Vector3(1.5, 1.5, 1.5)), children: [] };
    const right: Node = { matrix: Matrix4.compose(new Vector3(5, 1, -2), Quaternion.fromAxisAngle(new Vector3(1, 0, 0), -0.4), new Vector3(1, 1, 1)), children: [] };
    for (let i = 0; i < 6; i += 1) left.children.push(mesh(i % 3 === 0 ? 2 : 1, new Vector3(random() * 4 - 2, random() * 4 - 2, random() * 4 - 2), 0.4 + random() * 0.4));
    for (let i = 0; i < 6; i += 1) right.children.push(mesh(i % 3 === 0 ? 2 : 1, new Vector3(random() * 4 - 2, random() * 4 - 2, random() * 4 - 2), 0.4 + random() * 0.4));
    const root: Node = { children: [left, right] };
    const octree = new Octree().fromGraph(root, { layerMask: 1 });
    const check = (): void => {
      const included = worldTriangles(root, 1), excluded = worldTriangles(root, 2);
      expect(included.length).toBe(8 * 12);
      let rayHits = 0, capsuleHits = 0;
      for (let i = 0; i < 100; i += 1) {
        const target = new Vector3(random() * 14 - 7, random() * 8 - 4, random() * 8 - 4);
        const origin = new Vector3(random() * 30 - 15, 12, random() * 30 - 15);
        const ray = new Ray(origin, target.subtract(origin).normalize());
        const expected = bruteRay(included, ray), actual = octree.rayIntersect(ray);
        if (expected === false) expect(actual).toBe(false);
        else { expect(actual).not.toBe(false); expect(Math.abs((actual as { distance: number }).distance - expected)).toBeLessThan(1e-5); rayHits += 1; }
        if (actual) expect(excluded.includes((actual as { triangle: Triangle }).triangle)).toBe(false);
        // Half the capsules start beside a random triangle (included or excluded) to exercise contacts.
        const pool = i % 4 === 0 ? excluded : included, near = pool[Math.floor(random() * pool.length)]!;
        const start = i % 2 === 0
          ? near.a.add(new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(0.6))
          : new Vector3(random() * 14 - 7, random() * 6 - 3, random() * 6 - 3);
        const capsule = new Capsule(start, start.add(new Vector3(0, 0.8, 0)), 0.35);
        const expectedDepth = bruteCapsule(octree, included, capsule), result = octree.capsuleIntersect(capsule);
        if (expectedDepth === false) expect(result).toBe(false);
        else { expect(result).not.toBe(false); expect(Math.abs((result as { depth: number }).depth - expectedDepth)).toBeLessThan(1e-5); capsuleHits += 1; }
      }
      expect(rayHits).toBeGreaterThan(10);
      expect(capsuleHits).toBeGreaterThan(5);
    };
    check();
    // Reparent two layer-1 meshes from the left group to the rotated right group, then rebuild explicitly.
    right.children.push(...left.children.splice(1, 2));
    const stale = worldTriangles(root, 1);
    octree.rebuild();
    check();
    expect(stale.length).toBe(96);
    expect(() => new Octree().rebuild()).toThrow(/fromGraph/);
    const cyclic: Node = { children: [] };
    cyclic.children.push(cyclic);
    expect(() => new Octree().fromGraph(cyclic)).toThrow(/cycle/);
  });
});

describe("R187-282 RollerCoaster track kit", () => {
  const terrain = (x: number, z: number): number => 0.6 * Math.sin(x * 0.15) + 0.4 * Math.cos(z * 0.2);
  const points: readonly (readonly [number, number, number])[] = [[0, 6, 0], [24, 11, -4], [40, 5, 12], [30, 9, 34], [6, 4, 30], [-8, 8, 14]];

  it("closes the loop within 1 mm, keeps gauge within 1% and lands supports on terrain within 1 cm", () => {
    const coaster = generateRollerCoaster({ points, gauge: 1.2, steps: 400, terrainHeight: terrain });
    const [left, right] = coaster.rails, steps = 400;
    const at = (line: Float32Array, k: number) => [line[k * 3]!, line[k * 3 + 1]!, line[k * 3 + 2]!] as const;
    const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    for (const line of [left, right]) {
      expect(gap(at(line, 0), at(line, steps))).toBeLessThanOrEqual(0.001);
      // No kink at the seam: the closing step matches its neighbours and keeps direction.
      const before = gap(at(line, steps - 1), at(line, steps)), after = gap(at(line, 0), at(line, 1));
      expect(Math.abs(before - after) / after).toBeLessThan(0.05);
      const d0 = at(line, steps).map((v, i) => v - at(line, steps - 1)[i]!), d1 = at(line, 1).map((v, i) => v - at(line, 0)[i]!);
      const cosine = (d0[0]! * d1[0]! + d0[1]! * d1[1]! + d0[2]! * d1[2]!) / (Math.hypot(...d0) * Math.hypot(...d1));
      expect(cosine).toBeGreaterThan(Math.cos(3 * Math.PI / 180));
    }
    let worstGauge = 0;
    for (let k = 0; k <= steps; k += 1) worstGauge = Math.max(worstGauge, Math.abs(gap(at(left, k), at(right, k)) - 1.2) / 1.2);
    expect(worstGauge).toBeLessThanOrEqual(0.01);
    // Every rail vertex lies one rail radius from the sampled centre line.
    const railPart = coaster.parts.find((part) => part.materialSlot === "rail")!;
    const railPositions = railPart.geometry.positions as Float32Array;
    expect(railPositions.length / 3).toBe(2 * (steps + 1) * 9);
    for (let v = 0; v < railPositions.length / 3; v += 97) {
      const line = v < (steps + 1) * 9 ? left : right, k = Math.floor((v % ((steps + 1) * 9)) / 9);
      expect(Math.abs(gap([railPositions[v * 3]!, railPositions[v * 3 + 1]!, railPositions[v * 3 + 2]!], at(line, k)) - 0.06)).toBeLessThan(1e-4);
    }
    // Rail faces wind outward from their centre line.
    const indices = railPart.geometry.indices as Uint16Array | Uint32Array, normals = railPart.geometry.normals as Float32Array;
    for (let i = 0; i < indices.length; i += 3 * 37) {
      const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!].map((n) => [railPositions[n * 3]!, railPositions[n * 3 + 1]!, railPositions[n * 3 + 2]!]);
      const e1 = b!.map((x, j) => x - a![j]!), e2 = c!.map((x, j) => x - a![j]!);
      const face = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      const n = indices[i]! * 3;
      expect(face[0]! * normals[n]! + face[1]! * normals[n + 1]! + face[2]! * normals[n + 2]!).toBeGreaterThan(0);
    }
    expect(coaster.placements.length).toBeGreaterThan(10);
    const supportPositions = coaster.parts.find((part) => part.materialSlot === "support")!.geometry.positions as Float32Array;
    for (const support of coaster.placements) {
      expect(Math.abs(support.position[1] - terrain(support.position[0], support.position[2]))).toBeLessThanOrEqual(0.01);
      let lowest = Infinity;
      for (let i = 0; i < supportPositions.length; i += 3) {
        if (Math.hypot(supportPositions[i]! - support.position[0], supportPositions[i + 2]! - support.position[2]) <= 0.13) lowest = Math.min(lowest, supportPositions[i + 1]!);
      }
      expect(Math.abs(lowest - support.position[1])).toBeLessThanOrEqual(0.01);
    }
    expect(coaster.parts.map((part) => part.materialSlot)).toEqual(["rail", "tie", "support"]);
    expect(() => generateRollerCoaster({ points: [[0, 0, 0], [0, 0, 0], [1, 0, 0]] })).toThrow(RangeError);
  });
});

describe("R187-301 city prototypes and stable instance allocator", () => {
  it("draws prototype x material batches per pass for 1000 mixed instances and keeps IDs across edits", () => {
    const prototypes = createCityPrototypes();
    expect(Object.values(prototypes).map((p) => p.parts.map((part) => part.materialSlot))).toEqual([["carBody", "glass", "tire"], ["clothing", "skin"], ["facade", "glass", "roof"]]);
    for (const prototype of Object.values(prototypes)) {
      let lowest = Infinity;
      for (const part of prototype.parts) { const p = part.geometry.positions as Float32Array; for (let i = 1; i < p.length; i += 3) lowest = Math.min(lowest, p[i]!); }
      expect(Math.abs(lowest)).toBeLessThanOrEqual(0.01);
    }
    const city = new CityInstanceAllocator(prototypes);
    const kinds = ["car", "pedestrian", "skyscraper"] as const, ids: number[] = [];
    for (let i = 0; i < 1000; i += 1) ids.push(city.add(kinds[i % 3]!, { position: [i % 40, 0, Math.floor(i / 40)], yaw: i * 0.01 }));
    expect(city.size).toBe(1000);
    expect(new Set(ids).size).toBe(1000);
    expect(city.drawCount()).toBe(8);
    expect(city.drawCount(2)).toBe(16);
    const before = city.batches();
    expect(before.reduce((sum, batch) => sum + (batch.materialSlot === before.find((b) => b.kind === batch.kind)!.materialSlot ? batch.ids.length : 0), 0)).toBe(1000);
    // Remove every 10th instance, move 50 others, then add new ones: survivors keep their IDs and new IDs are fresh.
    for (let i = 0; i < 1000; i += 10) expect(city.remove(ids[i]!)).toBe(true);
    for (let i = 1; i < 500; i += 10) city.update(ids[i]!, { position: [100, 0, i], yaw: Math.PI });
    const added = city.add("car", { position: [0, 0, -5] });
    expect(ids.includes(added)).toBe(false);
    expect(city.size).toBe(901);
    for (let i = 0; i < 1000; i += 1) expect(city.get(ids[i]!)?.id).toBe(i % 10 === 0 ? undefined : ids[i]);
    const moved = ids[11]!, carBatch = city.batches().find((b) => b.kind === kinds[11 % 3] && b.materialSlot === prototypes[kinds[11 % 3]!].parts[0]!.materialSlot)!;
    const slot = carBatch.ids.indexOf(moved);
    expect(Array.from(carBatch.matrices.subarray(slot * 16 + 12, slot * 16 + 15))).toEqual([100, 0, 11]);
    expect(carBatch.matrices[slot * 16]).toBeCloseTo(-1, 6);
    expect(city.drawCount()).toBe(8);
    for (const id of [...ids, added]) if (city.get(id)?.kind === "pedestrian") city.remove(id);
    expect(city.drawCount()).toBe(6);
    expect(() => city.update(ids[0]!, { yaw: 1 })).toThrow(RangeError);
    expect(() => city.add("tram" as never, { position: [0, 0, 0] })).toThrow(RangeError);
  });
});
