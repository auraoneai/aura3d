import { describe, expect, it } from "vitest";
import { BezierInterpolant, Capsule, CatmullRomCurve3, LinearInterpolant, NURBSCurve, NURBSSurface, NURBSUtils,
  QuaternionLinearInterpolant, Ray, SplineCurve, Vector2, Vector3 } from "@aura3d/math";
import { Box3, Line3, Matrix4, SphericalHarmonics3, Vector3 as V } from "@aura3d/math/three";
import { Scene, SceneNode, Renderable, convexHullFromScene, deserializeScene, octreeFromScene, serializeScene } from "@aura3d/scene";
import { createSimplexNoise4D } from "../../../packages/engine/src/agent-api/procedural/noise.js";

const point = (x: number, y: number, w = 1) => ({ x, y, z: 0, w });
describe("WP14 math and scene adapters", () => {
  it("round trips weighted clipped curves and native knot derivatives", () => {
    const knots = [0, 0, 0, 2, 2, 4, 4, 4];
    const points = [point(1, 0), point(1, 1, Math.SQRT1_2), point(0, 1), point(-1, 1, Math.SQRT1_2), point(-1, 0)];
    const curve = new NURBSCurve(2, knots, points, { range: [0, 2] });
    const decoded = NURBSCurve.fromJSON(JSON.parse(JSON.stringify(curve)));
    expect(decoded.range).toEqual([0, 2]);
    expect(decoded.getPoint(0.5).x).toBeCloseTo(Math.SQRT1_2, 12);
    expect(() => NURBSCurve.fromJSON({ ...curve.toJSON(), version: 2 })).toThrow();
    for (const u of [0, 0.8, 1, 2, 2.1, 4]) {
      const span = NURBSUtils.findSpan(2, u, knots);
      expect(span).toBe(u < 2 ? 2 : 4);
      const rows = NURBSUtils.calcBasisFunctionDerivatives(span, u, 2, 1, knots);
      expect(rows[0]).toEqual(NURBSUtils.calcBasisFunctions(span, u, 2, knots));
      expect(rows[0]!.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
      expect(rows[1]!.reduce((a, b) => a + b)).toBeCloseTo(0, 12);
      const h = NURBSUtils.calcBSplinePoint(2, knots, points, u);
      const [p, d] = NURBSUtils.calcNURBSDerivatives(2, knots, points, u, 1);
      expect(p!.x).toBeCloseTo(h.x / h.w, 12);
      if (u < 2) {
        expect(decoded.getPoint(u / 2)).toEqual(curve.getPoint(u / 2));
        expect(decoded.getTangent(u / 2)).toEqual(curve.getTangent(u / 2));
        expect(d!.y * 2).toBeCloseTo(decoded.getDerivative(u / 2).y, 11);
      }
    }
    expect(() => NURBSUtils.findSpan(2, -1, knots)).toThrow();
    expect(() => NURBSUtils.calcBasisFunctions(2, 2, 2, knots)).toThrow();
  });

  it("respects surface parameter orientation and rejects parallel tangents", () => {
    const k = [0, 0, 1, 1];
    const plane = new NURBSSurface(1, 1, k, k, [[point(0, 0), point(0, 1)], [point(1, 0), point(1, 1)]]);
    for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) {
      expect(plane.getPoint(u, v)).toEqual(new Vector3(u, v, 0));
      expect(plane.getNormal(u, v)).toEqual(new Vector3(0, 0, 1));
    }
    const line = new NURBSSurface(1, 1, k, k, [[point(0, 0), point(1, 0)], [point(1, 0), point(2, 0)]]);
    expect(() => line.getNormal(0.5, 0.5)).toThrow(/parallel/);
  });

  it("retains interval hooks and buffer identity on 1,000 random seeks", () => {
    class Track extends LinearInterpolant {
      changes = 0;
      protected override intervalChanged() { this.changes++; }
    }
    const times = [0, 1, 2.5, 3, 9], values = [1, 7, 5, 3, 8];
    expect(() => new Track(times, values, 1, new Float32Array(0))).toThrow(/buffer/);
    const buffer = new Float64Array(1);
    const track = new Track(times, values, 1, buffer);
    let state = 745;
    for (let i = 0; i < 1000; i++) {
      state = state * 16807 % 2147483647;
      const t = 9 * state / 2147483647;
      const j = times.findIndex(time => time > t);
      const alpha = (t - times[j - 1]!) / (times[j]! - times[j - 1]!);
      expect(track.evaluate(t)).toBe(buffer);
      expect(buffer[0]).toBeCloseTo(values[j - 1]! * (1 - alpha) + values[j]! * alpha, 12);
    }
    track.evaluate(1.1);
    const before = track.changes;
    track.invalidate();
    track.evaluate(1.1);
    expect(track.changes).toBe(before + 1);
  });

  it("reports each clamped handle and supports rejection on import", () => {
    const options = { inTangents: [0, 0, -3, 1], outTangents: [4, 0, 0, 0] };
    const track = new BezierInterpolant([0, 1], [0, 1], 1, undefined, options);
    expect(track.adjustments.map(a => [a.handle, a.key, a.adjustedTime])).toEqual([["in", 1, 0], ["out", 0, 1]]);
    expect(() => new BezierInterpolant([0, 1], [0, 1], 1, undefined, { ...options, handlePolicy: "reject" })).toThrow(/outside/);
    options.inTangents[2] = 0.8;
    options.outTangents[0] = 0.2;
    track.invalidate();
    expect(track.adjustments).toEqual([]);
    expect(track.evaluate(0.2125)[0]).toBeCloseTo(0.15625, 10);
  });

  it("normalizes nonunit quaternion groups including endpoints without modifying keys", () => {
    const values = [0, 0, 0, 2, 0, 5, 0, 0, 0, 3, 0, 0, 0, -7, 0, 0];
    const track = new QuaternionLinearInterpolant([0, 1], values, 8);
    for (const t of [-1, 0, 0.5, 1, 2]) {
      const q = Array.from(track.evaluate(t));
      expect(Math.hypot(...q.slice(0, 4))).toBeCloseTo(1, 12);
      expect(Math.hypot(...q.slice(4))).toBeCloseTo(1, 12);
      if (t === 0.5) expect(q[1]).toBeCloseTo(Math.SQRT1_2, 12);
    }
    expect(values[3]).toBe(2);
    expect(() => new QuaternionLinearInterpolant([0], values, 5)).toThrow();
  });

  it("tracks fresh instance bounds under negative scale and ignores empty nodes", () => {
    let x = 1;
    const instance = {
      children: [], matrixWorld: new Matrix4().makeScale(-2, 1, 1), updateWorldMatrix() {},
      isInstancedMesh: true, boundingBox: new Box3(),
      computeBoundingBox() { this.boundingBox.set(new V(x, 0, 0), new V(x + 1, 1, 1)); }
    };
    const root = { children: [instance], matrixWorld: new Matrix4(), updateWorldMatrix() {} };
    expect(new Box3().expandByObject(root, true).min.x).toBe(-4);
    x = 5;
    expect(new Box3().expandByObject(root).max.x).toBe(-10);
  });

  it("preserves closest pairs and first-order irradiance symmetry on reused targets", () => {
    const a = new Line3(new V(), new V(2, 0, 0));
    expect(a.distanceSqToLine3(new Line3(new V(1, -1, 0), new V(1, 1, 0)))).toBeCloseTo(0, 12);
    expect(a.distanceSqToLine3(new Line3(new V(0, 2, 0), new V(2, 2, 0)))).toBeCloseTo(4, 12);
    expect(a.distanceSqToLine3(new Line3(new V(3, 0, 0), new V(3, 0, 0)))).toBeCloseTo(1, 12);
    expect(a.clone().start).not.toBe(a.start);
    const sh = new SphericalHarmonics3(), out = new V();
    sh.coefficients[0]!.set(1, 0, 0);
    sh.coefficients[3]!.set(0, 1, 0);
    const plus = sh.getIrradianceAt(new V(1, 0, 0), out).clone();
    sh.getAt(new V(0, 1, 0), out);
    expect(sh.getIrradianceAt(new V(-1, 0, 0), out)).toBe(out);
    expect(out.x).toBe(plus.x);
    expect(out.y).toBe(-plus.y);
  });

  it("samples independent 4D simplex corners and a closed time path", () => {
    const noise = createSimplexNoise4D(123);
    // Computed independently by sorting skewed coordinates (later axis wins ties) and taking
    // a signed dot product with each of the five corner gradients.
    expect(noise(1.2, -3.4, 5.6, -7.8)).toBeCloseTo(0.18243023981776918, 10);
    expect(noise(0.123, 0.456, 0.789, 0.321)).toBeCloseTo(-0.19920322427985626, 10);
    expect(noise(1, 2, 3, 4)).not.toBe(noise(1, 2, 3, 5));
    for (let i = 0; i < 10; i++) {
      const sample = (t: number) => noise(i / 10, -0.6, Math.cos(t), Math.sin(t));
      expect(sample(0)).toBeCloseTo(sample(2 * Math.PI), 10);
    }
  });

  it("transforms nested hulls and rebuilds layer-filtered collision snapshots after reparenting", () => {
    const root = new SceneNode(), other = new SceneNode(), mesh = new SceneNode(), hidden = new SceneNode();
    root.transform.setPosition(3, 0, 0);
    root.addChild(mesh).addChild(other).addChild(hidden);
    mesh.transform.setRotation(0, 0, Math.SQRT1_2, Math.SQRT1_2);
    mesh.renderable = hidden.renderable = new Renderable({ geometry: "cube", material: "m" });
    hidden.layerMask = 2;
    hidden.transform.setPosition(0, 0, 3);
    const resolve = () => ({
      positions: [-1,-1,1, 1,-1,1, 1,1,1, -1,1,1, -1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1],
      indices: [0,1,2, 0,2,3]
    });
    const ray = new Ray(new Vector3(3, 0, 5));
    expect(convexHullFromScene(mesh, resolve).intersectRay(ray)?.z).toBeCloseTo(1, 8);
    const tree = octreeFromScene(root, resolve, 1);
    const hit = tree.rayIntersect(ray);
    expect(hit && hit.distance).toBeCloseTo(4, 8);
    other.transform.setPosition(5, 0, 0);
    other.addChild(mesh);
    expect(octreeFromScene(root, resolve, 1, tree)).toBe(tree);
    expect(tree.rayIntersect(ray)).toBe(false);
    for (let i = 0; i < 100; i++) {
      const x = 7.3 + (i % 10) * 0.15, y = -0.7 + Math.floor(i / 10) * 0.15;
      const z = 1.02 + i / 1000;
      const contact = tree.capsuleIntersect(new Capsule(new Vector3(x, y, z), new Vector3(x, y, z + 1), 0.2));
      const rayHit = tree.rayIntersect(new Ray(new Vector3(x, y, z)));
      expect(rayHit && rayHit.distance).toBeCloseTo(z - 1, 6);
      expect(contact && contact.depth).toBeCloseTo(1.2 - z, 6);
    }
  });

  it("clamps out-of-range open spline parameters and rejects empty or non-finite inputs", () => {
    const spline = new SplineCurve([new Vector2(0, 0), new Vector2(2, 4), new Vector2(5, 1)]);
    expect(spline.getPoint(-0.5)).toEqual(spline.getPoint(0));
    expect(spline.getPoint(1.5)).toEqual(spline.getPoint(1));
    expect(() => spline.getPoint(Number.NaN)).toThrow(/finite/);
    expect(() => spline.getPoint(Number.POSITIVE_INFINITY)).toThrow(/finite/);

    expect(() => new CatmullRomCurve3([]).getPoint(0.5)).toThrow(/at least one control point/);
    expect(new CatmullRomCurve3([new Vector3(3, 4, 5)]).getPoint(0.5)).toEqual(new Vector3(3, 4, 5));
    const open = new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(2, 3, 1), new Vector3(4, 0, 2)], false);
    expect(open.getPoint(-0.25)).toEqual(open.getPoint(0));
    expect(open.getPoint(1.25)).toEqual(open.getPoint(1));
    expect(() => open.getPoint(Number.NaN)).toThrow(/finite/);
    const closed = new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(1, 2, 0)], true);
    expect(closed.getPoint(1.25).distanceTo(closed.getPoint(0.25))).toBeLessThan(1e-12);
  });

  it("round-trips TransformNode inheritParentRotation through SceneSerializer (R187-257)", () => {
    const scene = new Scene();
    const parent = scene.createNode("parent");
    const gyro = scene.createNode("gyro");
    const regular = scene.createNode("regular");
    scene.root.addChild(parent);
    parent.addChild(gyro).addChild(regular);
    parent.transform.setRotation(0, Math.SQRT1_2, 0, Math.SQRT1_2);
    gyro.transform.setInheritParentRotation(false);

    const snapshot = serializeScene(scene);
    const parentSnap = snapshot.root.children[0]!;
    expect(parentSnap.children[0]!.transform.inheritParentRotation).toBe(false);
    expect("inheritParentRotation" in parentSnap.children[1]!.transform).toBe(false);

    const restored = deserializeScene(JSON.parse(JSON.stringify(snapshot)));
    const restoredGyro = restored.getNodeById(gyro.id)!;
    const restoredRegular = restored.getNodeById(regular.id)!;
    expect(restoredGyro.transform.inheritParentRotation).toBe(false);
    expect(restoredRegular.transform.inheritParentRotation).toBe(true);
    restored.updateWorldTransforms();
    // Gyro keeps identity world basis despite the parent's 90-degree Y rotation.
    expect(restoredGyro.transform.worldMatrix[0]).toBeCloseTo(1, 6);
    expect(restoredGyro.transform.worldMatrix[10]).toBeCloseTo(1, 6);

    const invalid = JSON.parse(JSON.stringify(snapshot));
    invalid.root.children[0].children[0].transform.inheritParentRotation = "no";
    expect(() => deserializeScene(invalid)).toThrow(/inheritParentRotation/);
    scene.dispose();
    restored.dispose();
  });
});
