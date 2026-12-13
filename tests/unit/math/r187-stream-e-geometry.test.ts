import { describe, expect, it, vi } from "vitest";
import { Box3, Euler, Frustum, FrustumArray, Line3, Matrix3, Matrix4, Quaternion, Ray, Sphere, SphericalHarmonics3, Triangle, Vector2, Vector3, Vector4 } from "@aura3d/math/three";

const near = (actual: readonly number[], expected: readonly number[], tolerance = 1e-6) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(Math.abs(value - expected[i]!)).toBeLessThanOrEqual(tolerance));
};
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);

describe("Stream E mutable geometry contracts", () => {
  it("R187-729 reconstructs each Euler order near both poles without notifying observers", () => {
    const observer = vi.fn();
    const euler = new Euler()._onChange(observer);
    for (const order of ["XYZ", "XZY", "YXZ", "YZX", "ZXY", "ZYX"] as const) {
      for (const sign of [-1, 1]) {
        const angles = [0.45, -0.3, 0.77];
        angles["XYZ".indexOf(order[1]!)] = sign * (Math.PI / 2 - 1e-9);
        const matrix = new Matrix4().makeRotationFromEuler(new Euler(angles[0], angles[1], angles[2], order));
        euler.setFromRotationMatrix(matrix, order, false);
        expect(euler.order).toEqual(order);
        near(new Matrix4().makeRotationFromEuler(euler).elements, matrix.elements);
      }
    }
    expect(observer).not.toHaveBeenCalled();
  });

  it.each(["minus-one-to-one", "zero-to-one"] as const)("R187-730 classifies volumes at six clip planes (%s)", (range) => {
    for (const reversed of [false, true]) {
      const projection = new Matrix4().makeOrthographicForDepthRange(-2, 3, 4, -5, 1, 11, range, reversed);
      const frustum = new Frustum().setFromProjectionMatrixDepthRange(projection, range, reversed);
      const centers = [v(-2, 0, -6), v(3, 0, -6), v(0, -5, -6), v(0, 4, -6), v(0, 0, -1), v(0, 0, -11)];
      const outward = [v(-1), v(1), v(0, -1), v(0, 1), v(0, 0, 1), v(0, 0, -1)];
      const extent = v(0.05, 0.05, 0.05);
      centers.forEach((center, i) => {
        for (const side of [-1, 1]) {
          const p = center.clone().addScaledVector(outward[i]!, side * 0.1);
          const clip = p.clone().applyMatrix4(projection);
          const inside = Math.abs(clip.x) <= 1 && Math.abs(clip.y) <= 1 && clip.z >= (range === "zero-to-one" ? 0 : -1) && clip.z <= 1;
          expect(frustum.intersectsSphere(new Sphere(p, 0.05))).toBe(inside);
          expect(frustum.intersectsBox(new Box3(p.clone().sub(extent), p.clone().add(extent)))).toBe(inside);
        }
      });
    }
  });

  it("R187-731 uses each view's explicit clip convention and drops removed-eye visibility", () => {
    const left = { viewProjectionMatrix: new Matrix4().makeOrthographicForDepthRange(-1, 1, 1, -1, 1, 5, "zero-to-one", true) };
    const right = {
      depthRange: "minus-one-to-one" as const,
      viewProjectionMatrix: new Matrix4().makeOrthographicForDepthRange(-1, 1, 1, -1, 1, 5, "minus-one-to-one", true).multiply(new Matrix4().makeTranslation(-10, 0, 0))
    };
    const frustums = new FrustumArray();
    const set = (cameras: (typeof left | typeof right)[]) => frustums.setFromArrayCamera({ cameras, depthRange: "zero-to-one", reversedDepth: true });
    expect(set([left, right]).containsPoint(v(10, 0, -4.9))).toBe(true);
    expect(frustums.containsPoint(v(10, 0, -5.1))).toBe(false);
    expect(set([left]).containsPoint(v(10, 0, -4.9))).toBe(false);
    expect(frustums.containsPoint(v(0, 0, -4.9))).toBe(true);
    expect(set([]).containsPoint(v(0, 0, -4.9))).toBe(false);
  });

  it("R187-732 handles crossing, parallel and point segments without sharing clone endpoints", () => {
    const line = new Line3(v(-1), v(1));
    const copy = line.clone();
    copy.start.set(100, 1, 1);
    copy.end.set(200, 2, 2);
    near(line.start.toArray(), [-1, 0, 0]);
    near(line.end.toArray(), [1, 0, 0]);
    for (const [other, squared] of [[new Line3(v(0, -1), v(0, 1)), 0], [new Line3(v(-1, 2), v(1, 2)), 4], [new Line3(v(0, 3), v(0, 3)), 9]] as const) {
      const a = v(), b = v();
      expect(Math.abs(line.distanceSqToLine3(other, a, b) - squared)).toBeLessThanOrEqual(1e-10);
      expect(a.distanceToSquared(b)).toBeCloseTo(squared, 10);
    }
  });

  it("R187-734 transforms tangents and normals consistently, and pivots UVs before offsetting", () => {
    const transform = new Matrix4().makeRotationX(0.37).scale(v(2, 3, 0.5));
    const tangent = v(1, 1, 0).transformDirection(transform);
    const normal = v(1, -1, 0).applyNormalMatrix(new Matrix3().getNormalMatrix(transform));
    expect(Math.abs(tangent.dot(normal))).toBeLessThanOrEqual(1e-6);
    const uv = new Matrix3().setUvTransform(0.15, -0.1, 2, 4, 0.5, 0.3, 0.7);
    near(v(0.3, 0.7, 1).applyMatrix3(uv).toArray(), [0.45, 0.6, 1]);
  });

  it("R187-737 matches flat quaternion interpolation with overlapping input and output offsets", () => {
    const left = [0, 0, 0, 1], right = [0, Math.SQRT1_2, 0, -Math.SQRT1_2];
    for (const t of [0, 0.45, 1]) {
      const reference: number[] = [];
      Quaternion.slerpFlat(reference, 0, left, 0, right, 0, t);
      const shared = [8, ...left, ...right, 9];
      Quaternion.slerpFlat(shared, 3, shared, 1, shared, 5, t);
      near(shared.slice(3, 7), reference, 1e-11);
      const want = t === 1 ? right : left;
      if (t === 0 || t === 1) expect(Math.abs(reference.reduce((dot, value, i) => dot + value * want[i]!, 0))).toBeCloseTo(1, 11);
    }
  });

  it("R187-738 reuses the triangle target and leaves it untouched for a culled winding", () => {
    const ray = new Ray(v(0.25, 0.25, 2), v(0, 0, -1));
    const target = v();
    expect(ray.intersectTriangle(v(), v(1), v(0, 1), true, target)).toBe(target);
    near(target.toArray(), [0.25, 0.25, 0]);
    target.set(7, 8, 9);
    expect(ray.intersectTriangle(v(), v(0, 1), v(1), true, target)).toBeNull();
    expect(target.toArray()).toEqual([7, 8, 9]);
  });

  it("R187-739 computes the disjoint sphere union and treats an empty union as a no-op", () => {
    const sphere = new Sphere(v(), 1);
    expect(sphere.union(new Sphere(v(4), 1))).toBe(sphere);
    expect(sphere.union(new Sphere())).toBe(sphere);
    expect(sphere.center.toArray()).toEqual([2, 0, 0]);
    expect(sphere.radius).toBe(3);
  });

  it("R187-741 solves constant and odd irradiance against analytic basis values", () => {
    const sh = new SphericalHarmonics3();
    sh.coefficients[0]!.set(2, 3, 4);
    for (const direction of [v(1), v(0, 1), v(0, 0, -1)]) {
      near(sh.getIrradianceAt(direction, v()).toArray(), [2, 3, 4].map((n) => n * 0.886227));
    }
    sh.coefficients[0]!.set(0, 0, 0);
    sh.coefficients[3]!.set(1, 0, 0);
    near(sh.getIrradianceAt(v(1), v()).toArray(), [1.023328, 0, 0]);
    near(sh.getIrradianceAt(v(-1), v()).toArray(), [-1.023328, 0, 0]);
  });

  it("R187-742 reconstructs a point in a thin triangle, but returns null for a collinear triangle", () => {
    const a = v(), b = v(2), c = v(1, 1e-11), p = v(1, 4e-12);
    const weights = Triangle.getBarycoord(p, a, b, c, v())!;
    expect(weights.x + weights.y + weights.z).toBeCloseTo(1, 6);
    near(Triangle.getInterpolation(p, a, b, c, a, b, c, v())!.toArray(), p.toArray(), 1e-12);
    expect(Triangle.getInterpolation(p, a, b, v(1), a, b, c, new Vector2())).toBeNull();
  });

  it("R187-744 round-trips visible projected points and agrees on unit-quaternion basis rotations", () => {
    const projectionMatrix = new Matrix4().makePerspective(-1, 1, 1, -1, 1, 20);
    const matrixWorld = new Matrix4().makeTranslation(1, 2, 3);
    const camera = { projectionMatrix, projectionMatrixInverse: projectionMatrix.clone().invert(), matrixWorld, matrixWorldInverse: matrixWorld.clone().invert() };
    const p = v(1.2, 1.6, -3);
    near(p.clone().project(camera).unproject(camera).toArray(), p.toArray());
    const q = new Quaternion().setFromAxisAngle(v(1, 2, 3).normalize(), 0.9);
    const rotation = new Matrix4().makeRotationFromQuaternion(q);
    for (const basis of [v(1), v(0, 1), v(0, 0, 1)]) {
      near(basis.clone().applyQuaternion(q).toArray(), basis.clone().applyMatrix4(rotation).toArray());
    }
  });

  it("R187-745 yields finite unit axes for signed identities and reconstructs a half turn", () => {
    for (const w of [1, -1]) {
      const axisAngle = new Vector4().setAxisAngleFromQuaternion(new Quaternion(0, 0, 0, w));
      expect(axisAngle.toArray().every(Number.isFinite)).toBe(true);
      expect(Math.hypot(axisAngle.x, axisAngle.y, axisAngle.z)).toBe(1);
    }
    const matrix = new Matrix4().makeRotationAxis(v(1, -3, 2).normalize(), Math.PI);
    const a = new Vector4().setAxisAngleFromRotationMatrix(matrix);
    near(new Matrix4().makeRotationAxis(v(a.x, a.y, a.z), a.w).elements, matrix.elements);
    expect(new Vector4().setAxisAngleFromRotationMatrix(new Matrix4().makeRotationX(1e-4)).w).toBe(0);
  });
});
