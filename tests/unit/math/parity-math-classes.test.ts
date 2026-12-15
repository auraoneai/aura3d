/**
 * three.js r187 parity for the math rows: MathUtils additions, Plane JSON,
 * Matrix2, Box2, FrustumArray, and the mutable Line3, Spherical, Cylindrical
 * and SphericalHarmonics3 of `@aura3d/math/three`.
 *
 * Every expected value here is hand-computed in a comment, a mathematical
 * identity, or the result of an independent path through existing classes, so
 * each can be checked without any other engine.
 *
 * Disclosure: while writing the implementation its output was also compared
 * with three 0.187.0 run as a black box in a scratch directory outside the
 * repository. That informed behaviour choices where a definition leaves room
 * (what an empty box contains, which of two keys at one position wins). None
 * of that engine's output or source is stored in this repository.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, createArrayCamera } from "@aura3d/scene";
import {
  DEG2RAD,
  RAD2DEG,
  MathUtils,
  ceilPowerOfTwo,
  floorPowerOfTwo,
  generateUUID,
  getNormalizationScale,
  randFloat,
  randFloatSpread,
  randInt,
  setQuaternionFromProperEuler,
  Cylindrical as ImmutableCylindrical,
  Line3 as ImmutableLine3,
  Spherical as ImmutableSpherical,
  SphericalHarmonics3 as ImmutableSphericalHarmonics3,
  Vector3 as ImmutableVector3
} from "../../../packages/math/src/index";
import {
  Box2,
  Box3,
  Cylindrical,
  FrustumArray,
  Line3,
  Matrix2,
  Matrix4,
  Plane,
  Quaternion,
  Sphere,
  Spherical,
  SphericalHarmonics3,
  Vector2,
  Vector3,
  WebGLCoordinateSystem,
  WebGPUCoordinateSystem
} from "../../../packages/math/src/three/index";

function mulberry(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function expectClose(actual: ArrayLike<number>, expected: readonly number[], digits = 10): void {
  expect(actual.length).toBe(expected.length);
  expected.forEach((value, index) => expect(actual[index], `component ${index}`).toBeCloseTo(value, digits));
}

afterEach(() => vi.restoreAllMocks());

describe("MathUtils additions", () => {
  it("exports the degree and radian factors at the top level and on the namespace", () => {
    expect(DEG2RAD * 180).toBeCloseTo(Math.PI, 15);
    expect(RAD2DEG * Math.PI).toBeCloseTo(180, 12);
    expect(DEG2RAD * RAD2DEG).toBeCloseTo(1, 15);
    expect(MathUtils.DEG2RAD).toBe(DEG2RAD);
    expect(MathUtils.RAD2DEG).toBe(RAD2DEG);
    expect(MathUtils.degToRad(90)).toBe(90 * DEG2RAD);
  });

  describe("setQuaternionFromProperEuler", () => {
    const AXES: Record<string, Vector3> = { X: new Vector3(1, 0, 0), Y: new Vector3(0, 1, 0), Z: new Vector3(0, 0, 1) };
    const ORDERS = ["XYX", "XZX", "YXY", "YZY", "ZXZ", "ZYZ"] as const;

    it("equals the product of the three axis rotations for every proper order", () => {
      const random = mulberry(11);
      for (const order of ORDERS) {
        for (let trial = 0; trial < 20; trial += 1) {
          const a = (random() - 0.5) * 6, b = (random() - 0.5) * 6, c = (random() - 0.5) * 6;
          const expected = new Quaternion().setFromAxisAngle(AXES[order[0]!]!, a)
            .multiply(new Quaternion().setFromAxisAngle(AXES[order[1]!]!, b))
            .multiply(new Quaternion().setFromAxisAngle(AXES[order[2]!]!, c));
          const actual = new Quaternion();
          setQuaternionFromProperEuler(actual, a, b, c, order);
          expectClose(actual.toArray(), expected.toArray(), 12);
          expect(actual.length()).toBeCloseTo(1, 12);
        }
      }
    });

    it("reduces to single-axis rotations when the other angles are zero", () => {
      const q = new Quaternion();
      setQuaternionFromProperEuler(q, 0.8, 0, 0, "ZXZ");
      expectClose(q.toArray(), [0, 0, Math.sin(0.4), Math.cos(0.4)], 12);
      setQuaternionFromProperEuler(q, 0, 0.8, 0, "ZXZ");
      expectClose(q.toArray(), [Math.sin(0.4), 0, 0, Math.cos(0.4)], 12);
      // With no middle rotation the first and third angles share an axis and add.
      setQuaternionFromProperEuler(q, 0.3, 0, 0.5, "YZY");
      expectClose(q.toArray(), [0, Math.sin(0.4), 0, Math.cos(0.4)], 12);
    });

    it("rotates a vector as the intrinsic sequence describes", () => {
      // ZXZ with a = 90 degrees, b = 90 degrees, c = 0: as a fixed-axis product the X turn applies first,
      // taking +Y to +Z; the Z turn then leaves +Z alone.
      const q = new Quaternion();
      setQuaternionFromProperEuler(q, Math.PI / 2, Math.PI / 2, 0, "ZXZ");
      expectClose(new Vector3(0, 1, 0).applyQuaternion(q).toArray(), [0, 0, 1], 12);
      // +X is untouched by the X turn and then goes to +Y under the Z turn.
      expectClose(new Vector3(1, 0, 0).applyQuaternion(q).toArray(), [0, 1, 0], 12);
    });

    it("composed with the reversed, negated sequence gives the identity", () => {
      const forward = new Quaternion(), backward = new Quaternion();
      setQuaternionFromProperEuler(forward, 0.3, 0.7, -1.1, "XYX");
      setQuaternionFromProperEuler(backward, 1.1, -0.7, -0.3, "XYX");
      expectClose(forward.multiply(backward).toArray(), [0, 0, 0, 1], 12);
    });

    it("warns and leaves the quaternion unchanged for an order that is not a proper Euler order", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const q = new Quaternion(9, 8, 7, 6);
      for (const order of ["XYZ", "XXY", "XY", "ABA", ""]) setQuaternionFromProperEuler(q, 1, 2, 3, order as never);
      expect(q.toArray()).toEqual([9, 8, 7, 6]);
      expect(warn).toHaveBeenCalledTimes(5);
      expect(String(warn.mock.calls[0]![0])).toContain("XYZ");
    });
  });

  describe("normalize, denormalize and getNormalizationScale", () => {
    it("reports the integer that represents 1.0 for each integer array type", () => {
      expect(getNormalizationScale(new Uint8Array(1))).toBe(255);
      expect(getNormalizationScale(new Uint8ClampedArray(1))).toBe(255);
      expect(getNormalizationScale(new Int8Array(1))).toBe(127);
      expect(getNormalizationScale(new Uint16Array(1))).toBe(65535);
      expect(getNormalizationScale(new Int16Array(1))).toBe(32767);
      expect(getNormalizationScale(new Uint32Array(1))).toBe(4294967295);
      expect(getNormalizationScale(new Int32Array(1))).toBe(2147483647);
      expect(getNormalizationScale(new Float32Array(1))).toBeUndefined();
      expect(getNormalizationScale(new Float64Array(1))).toBeUndefined();
      expect(getNormalizationScale([1, 2])).toBeUndefined();
      expect(MathUtils.getNormalizationScale(new Int8Array(1))).toBe(127);
    });

    it("scales and rounds on normalize", () => {
      expect(MathUtils.normalize(1, new Uint8Array(1))).toBe(255);
      expect(MathUtils.normalize(0.5, new Uint8Array(1))).toBe(128);     // round(127.5)
      expect(MathUtils.normalize(0, new Uint8Array(1))).toBe(0);
      expect(MathUtils.normalize(-1, new Int8Array(1))).toBe(-127);
      expect(MathUtils.normalize(0.5, new Int8Array(1))).toBe(64);       // round(63.5)
      expect(MathUtils.normalize(0.5, new Uint16Array(1))).toBe(32768);  // round(32767.5)
      expect(MathUtils.normalize(0.5, new Int16Array(1))).toBe(16384);   // round(16383.5)
      expect(MathUtils.normalize(1, new Uint32Array(1))).toBe(4294967295);
      expect(MathUtils.normalize(-1, new Int32Array(1))).toBe(-2147483647);
    });

    it("divides on denormalize and clamps the most negative signed integer to -1", () => {
      expect(MathUtils.denormalize(255, new Uint8Array(1))).toBe(1);
      expect(MathUtils.denormalize(51, new Uint8Array(1))).toBeCloseTo(0.2, 15);
      expect(MathUtils.denormalize(127, new Int8Array(1))).toBe(1);
      expect(MathUtils.denormalize(-127, new Int8Array(1))).toBe(-1);
      expect(MathUtils.denormalize(-128, new Int8Array(1))).toBe(-1);    // -128 / 127 clamps
      expect(MathUtils.denormalize(-32768, new Int16Array(1))).toBe(-1);
      expect(MathUtils.denormalize(65535, new Uint16Array(1))).toBe(1);
      expect(MathUtils.denormalize(-2147483648, new Int32Array(1))).toBe(-1);
    });

    it("leaves float values unchanged", () => {
      for (const array of [new Float32Array(1), new Float64Array(1)]) {
        expect(MathUtils.normalize(0.37, array)).toBe(0.37);
        expect(MathUtils.denormalize(-12.5, array)).toBe(-12.5);
      }
    });

    it("round-trips within half a step of the integer type", () => {
      const random = mulberry(3);
      for (const array of [new Uint8Array(1), new Int8Array(1), new Uint16Array(1), new Int16Array(1)]) {
        const scale = getNormalizationScale(array)!;
        const signed = array instanceof Int8Array || array instanceof Int16Array;
        for (let i = 0; i < 50; i += 1) {
          const value = signed ? random() * 2 - 1 : random();
          const restored = MathUtils.denormalize(MathUtils.normalize(value, array), array);
          expect(Math.abs(restored - value)).toBeLessThanOrEqual(0.5 / scale + 1e-12);
        }
      }
    });

    it("throws a TypeError for anything that is not a float or integer typed array", () => {
      expect(() => MathUtils.normalize(0.5, [] as never)).toThrow(TypeError);
      expect(() => MathUtils.denormalize(5, new BigInt64Array(1) as never)).toThrow(TypeError);
      expect(() => MathUtils.normalize(0.5, new DataView(new ArrayBuffer(4)) as never)).toThrow(/typed array/);
    });
  });

  describe("R187-746 power-of-two, UUID, and random helpers", () => {
    it("ceilPowerOfTwo and floorPowerOfTwo handle powers, fractions, and degenerate inputs", () => {
      expect(MathUtils.ceilPowerOfTwo).toBe(ceilPowerOfTwo);
      expect(MathUtils.floorPowerOfTwo).toBe(floorPowerOfTwo);

      for (const p of [1, 2, 4, 16, 1024]) {
        expect(ceilPowerOfTwo(p)).toBe(p);
        expect(floorPowerOfTwo(p)).toBe(p);
      }
      expect(ceilPowerOfTwo(3)).toBe(4);
      expect(ceilPowerOfTwo(5)).toBe(8);
      expect(ceilPowerOfTwo(17)).toBe(32);
      expect(ceilPowerOfTwo(0.3)).toBe(0.5);
      expect(ceilPowerOfTwo(0.6)).toBe(1);

      expect(floorPowerOfTwo(3)).toBe(2);
      expect(floorPowerOfTwo(7)).toBe(4);
      expect(floorPowerOfTwo(19)).toBe(16);
      expect(floorPowerOfTwo(0.75)).toBe(0.5);
      expect(floorPowerOfTwo(1.9)).toBe(1);

      // Degenerate inputs match three.js Math.pow(2, ceil/floor(log(v)/LN2)) semantics.
      expect(ceilPowerOfTwo(0)).toBe(0);
      expect(floorPowerOfTwo(0)).toBe(0);
      expect(ceilPowerOfTwo(-4)).toBeNaN();
      expect(floorPowerOfTwo(-4)).toBeNaN();
      expect(ceilPowerOfTwo(Number.NaN)).toBeNaN();
      expect(floorPowerOfTwo(Number.NaN)).toBeNaN();
      expect(ceilPowerOfTwo(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
      expect(floorPowerOfTwo(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    });

    it("generateUUID produces unique lowercase RFC4122 v4 identifiers and sets version/variant bits", () => {
      expect(MathUtils.generateUUID).toBe(generateUUID);
      const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      const seen = new Set<string>();
      for (let i = 0; i < 256; i += 1) {
        const id = generateUUID();
        expect(id).toMatch(pattern);
        seen.add(id);
      }
      expect(seen.size).toBe(256);

      vi.spyOn(Math, "random").mockReturnValue(0);
      expect(generateUUID()).toBe("00000000-0000-4000-8000-000000000000");
      vi.spyOn(Math, "random").mockReturnValue(0.9999999999999999);
      const high = generateUUID();
      expect(high).toMatch(pattern);
    });

    it("randInt returns inclusive integers across positive, negative, and degenerate equal bounds", () => {
      expect(MathUtils.randInt).toBe(randInt);
      for (const [low, high] of [[0, 10], [-5, -2], [-3, 3], [7, 7]] as const) {
        for (let i = 0; i < 64; i += 1) {
          const v = randInt(low, high);
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(low);
          expect(v).toBeLessThanOrEqual(high);
        }
      }
      vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(1 - 1e-12);
      expect(randInt(-4, 6)).toBe(-4);
      expect(randInt(-4, 6)).toBe(6);
      expect(randInt(Number.NaN, 5)).toBeNaN();
    });

    it("randFloat stays within bounds for normal, negative, inverted, and degenerate inputs", () => {
      expect(MathUtils.randFloat).toBe(randFloat);
      for (let i = 0; i < 64; i += 1) {
        const pos = randFloat(2.5, 5.5);
        expect(pos).toBeGreaterThanOrEqual(2.5);
        expect(pos).toBeLessThan(5.5);
        const neg = randFloat(-10, -2.5);
        expect(neg).toBeGreaterThanOrEqual(-10);
        expect(neg).toBeLessThan(-2.5);
        const inv = randFloat(5, 1);
        expect(inv).toBeGreaterThan(1);
        expect(inv).toBeLessThanOrEqual(5);
      }
      expect(randFloat(3.5, 3.5)).toBe(3.5);
      vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.5);
      expect(randFloat(-2, 6)).toBe(-2);
      expect(randFloat(-2, 6)).toBe(2);
      expect(randFloat(0, Number.NaN)).toBeNaN();
    });

    it("randFloatSpread stays within [-|range|/2, |range|/2] and handles zero and negative ranges", () => {
      expect(MathUtils.randFloatSpread).toBe(randFloatSpread);
      expect(Math.abs(randFloatSpread(0))).toBe(0);
      for (const range of [4, -4, 0.25]) {
        const half = Math.abs(range) / 2;
        for (let i = 0; i < 64; i += 1) {
          const v = randFloatSpread(range);
          expect(v).toBeGreaterThanOrEqual(-half);
          expect(v).toBeLessThanOrEqual(half);
        }
      }
      vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValueOnce(1 - 1e-12);
      expect(randFloatSpread(10)).toBe(5);
      expect(randFloatSpread(10)).toBe(0);
      expect(randFloatSpread(10)).toBeCloseTo(-5, 10);
      expect(randFloatSpread(Number.NaN)).toBeNaN();
    });
  });
});

describe("Plane JSON", () => {
  it("serializes the normal as an array with the constant", () => {
    expect(new Plane(new Vector3(0, 1, 0), -2).toJSON()).toEqual({ normal: [0, 1, 0], constant: -2 });
    expect(JSON.stringify(new Plane(new Vector3(0, 1, 0), -2))).toBe('{"normal":[0,1,0],"constant":-2}');
  });

  it("round-trips through JSON text and returns the receiver", () => {
    const original = new Plane(new Vector3(0.6, 0, -0.8), 3.25);
    const restored = new Plane();
    expect(restored.fromJSON(JSON.parse(JSON.stringify(original)))).toBe(restored);
    expect(restored.equals(original)).toBe(true);
    expect(restored.normal).not.toBe(original.normal);
    expect(restored.distanceToPoint(new Vector3(1, 5, 1))).toBeCloseTo(0.6 - 0.8 + 3.25, 12);
  });
});

describe("Matrix2", () => {
  it("is the identity by default and stores entries column-major", () => {
    expect(new Matrix2().elements).toEqual([1, 0, 0, 1]);
    expect(new Matrix2(1, 2, 3, 4).elements).toEqual([1, 3, 2, 4]);
    expect(new Matrix2().set(1, 2, 3, 4).elements).toEqual([1, 3, 2, 4]);
    expect(new Matrix2().isMatrix2).toBe(true);
    expect(new Matrix2(5, 6, 7, 8).identity().elements).toEqual([1, 0, 0, 1]);
  });

  it("reads and writes arrays in column-major order with an offset", () => {
    expect(new Matrix2().fromArray([9, 1, 2, 3, 4], 1).elements).toEqual([1, 2, 3, 4]);
    expect(new Matrix2(1, 2, 3, 4).toArray()).toEqual([1, 3, 2, 4]);
    expect(new Matrix2(1, 2, 3, 4).toArray([7, 7], 2)).toEqual([7, 7, 1, 3, 2, 4]);
  });

  it("computes the determinant and the inverse", () => {
    const m = new Matrix2(1, 2, 3, 4);
    expect(m.determinant()).toBe(-2); // 1 * 4 - 2 * 3
    // Inverse of [[1, 2], [3, 4]] is (1 / -2) * [[4, -2], [-3, 1]] = [[-2, 1], [1.5, -0.5]].
    expect(m.clone().invert().elements).toEqual([-2, 1.5, 1, -0.5]);
    expectClose(new Matrix2().multiplyMatrices(m, m.clone().invert()).elements, [1, 0, 0, 1], 12);
    expectClose(new Matrix2().multiplyMatrices(m.clone().invert(), m).elements, [1, 0, 0, 1], 12);
  });

  it("turns a singular matrix into the zero matrix on invert", () => {
    expect(new Matrix2(1, 2, 2, 4).invert().elements).toEqual([0, 0, 0, 0]);
    expect(new Matrix2(0, 0, 0, 0).invert().elements).toEqual([0, 0, 0, 0]);
  });

  it("multiplies in the stated order", () => {
    // [[1, 2], [3, 4]] * [[0, 1], [1, 0]] = [[2, 1], [4, 3]]
    const a = new Matrix2(1, 2, 3, 4), b = new Matrix2(0, 1, 1, 0);
    expect(new Matrix2().multiplyMatrices(a, b).elements).toEqual([2, 4, 1, 3]);
    expect(a.clone().multiply(b).elements).toEqual([2, 4, 1, 3]);
    // [[0, 1], [1, 0]] * [[1, 2], [3, 4]] = [[3, 4], [1, 2]]
    expect(a.clone().premultiply(b).elements).toEqual([3, 1, 4, 2]);
  });

  it("rotates counterclockwise in radians, and a rotation's transpose is its inverse", () => {
    const quarter = new Matrix2().makeRotation(Math.PI / 2);
    expectClose(quarter.applyToVector2(new Vector2(1, 0)).toArray(), [0, 1], 12);
    expectClose(quarter.applyToVector2(new Vector2(0, 1)).toArray(), [-1, 0], 12);
    const rotation = new Matrix2().makeRotation(0.7);
    expect(rotation.determinant()).toBeCloseTo(1, 12);
    expectClose(rotation.clone().transpose().elements, rotation.clone().invert().elements, 12);
    expectClose(rotation.clone().multiply(new Matrix2().makeRotation(-0.7)).elements, [1, 0, 0, 1], 12);
  });

  it("applies the right-hand factor first", () => {
    // Scale (1, 0) by (2, 3) to (2, 0), then turn a quarter to (0, 2).
    const combined = new Matrix2().makeRotation(Math.PI / 2).multiply(new Matrix2().makeScale(2, 3));
    expectClose(combined.applyToVector2(new Vector2(1, 0)).toArray(), [0, 2], 12);
    expect(new Matrix2(1, 2, 3, 4).applyToVector2(new Vector2(1, 1)).toArray()).toEqual([3, 7]);
  });

  it("transposes, copies, clones and compares", () => {
    const m = new Matrix2(1, 2, 3, 4);
    expect(m.clone().transpose().elements).toEqual([1, 2, 3, 4]);
    const copy = m.clone();
    expect(copy).not.toBe(m);
    expect(copy.elements).not.toBe(m.elements);
    expect(copy.equals(m)).toBe(true);
    copy.elements[0] = 9;
    expect(copy.equals(m)).toBe(false);
    expect(new Matrix2().copy(m).equals(m)).toBe(true);
  });
});

describe("Box2", () => {
  const box = () => new Box2(new Vector2(0, 0), new Vector2(2, 4));

  it("starts empty, and an empty box has zero centre and size", () => {
    const empty = new Box2();
    expect(empty.isBox2).toBe(true);
    expect(empty.isEmpty()).toBe(true);
    expect([empty.min.x, empty.min.y, empty.max.x, empty.max.y]).toEqual([Infinity, Infinity, -Infinity, -Infinity]);
    expect(empty.getCenter(new Vector2(9, 9)).toArray()).toEqual([0, 0]);
    expect(empty.getSize(new Vector2(9, 9)).toArray()).toEqual([0, 0]);
    expect(empty.distanceToPoint(new Vector2(1, 1))).toBe(Infinity);
    expect(new Box2(new Vector2(1, 1), new Vector2(1, 1)).isEmpty()).toBe(false);
  });

  it("builds from points, and from a centre and size", () => {
    const fromPoints = new Box2().setFromPoints([new Vector2(3, 1), new Vector2(-1, 5), new Vector2(0, 0)]);
    expect([fromPoints.min.toArray(), fromPoints.max.toArray()]).toEqual([[-1, 0], [3, 5]]);
    expect(box().setFromPoints([]).isEmpty()).toBe(true);
    const centred = new Box2().setFromCenterAndSize(new Vector2(1, 1), new Vector2(4, 2));
    expect([centred.min.toArray(), centred.max.toArray()]).toEqual([[-1, 0], [3, 2]]);
  });

  it("reports centre, size and a point as fractions of the extents", () => {
    expect(box().getCenter(new Vector2()).toArray()).toEqual([1, 2]);
    expect(box().getSize(new Vector2()).toArray()).toEqual([2, 4]);
    expect(box().getParameter(new Vector2(1, 1), new Vector2()).toArray()).toEqual([0.5, 0.25]);
    expect(box().getParameter(new Vector2(2, 4), new Vector2()).toArray()).toEqual([1, 1]);
  });

  it("grows by a point, a vector and a scalar", () => {
    expect(box().expandByPoint(new Vector2(-3, 9)).min.toArray()).toEqual([-3, 0]);
    expect(box().expandByPoint(new Vector2(-3, 9)).max.toArray()).toEqual([2, 9]);
    const byVector = box().expandByVector(new Vector2(1, 2));
    expect([byVector.min.toArray(), byVector.max.toArray()]).toEqual([[-1, -2], [3, 6]]);
    const byScalar = box().expandByScalar(0.5);
    expect([byScalar.min.toArray(), byScalar.max.toArray()]).toEqual([[-0.5, -0.5], [2.5, 4.5]]);
    // Shrinking past the centre leaves a reversed, empty interval.
    expect(box().expandByScalar(-3).isEmpty()).toBe(true);
    const single = new Box2().expandByPoint(new Vector2(2, 3));
    expect([single.min.toArray(), single.max.toArray()]).toEqual([[2, 3], [2, 3]]);
  });

  it("tests containment including the boundary", () => {
    expect(box().containsPoint(new Vector2(1, 1))).toBe(true);
    expect(box().containsPoint(new Vector2(2, 4))).toBe(true);
    expect(box().containsPoint(new Vector2(2.0001, 4))).toBe(false);
    expect(box().containsBox(new Box2(new Vector2(0.5, 0.5), new Vector2(2, 4)))).toBe(true);
    expect(box().containsBox(new Box2(new Vector2(0.5, 0.5), new Vector2(2.5, 4)))).toBe(false);
    expect(box().containsBox(new Box2())).toBe(true);
    expect(new Box2().containsBox(box())).toBe(false);
  });

  it("intersects touching boxes and never an empty box", () => {
    expect(box().intersectsBox(new Box2(new Vector2(2, 4), new Vector2(3, 5)))).toBe(true);
    expect(box().intersectsBox(new Box2(new Vector2(2.01, 0), new Vector2(3, 5)))).toBe(false);
    expect(box().intersectsBox(new Box2(new Vector2(-5, 1), new Vector2(9, 2)))).toBe(true);
    expect(box().intersectsBox(new Box2())).toBe(false);
    expect(new Box2().intersectsBox(box())).toBe(false);
  });

  it("clamps a point and measures the distance to it", () => {
    expect(box().clampPoint(new Vector2(5, -3), new Vector2()).toArray()).toEqual([2, 0]);
    expect(box().clampPoint(new Vector2(1, 1), new Vector2()).toArray()).toEqual([1, 1]);
    expect(box().distanceToPoint(new Vector2(5, 8))).toBe(5); // 3-4-5 triangle from the corner (2, 4)
    expect(box().distanceToPoint(new Vector2(1, 1))).toBe(0);
    expect(box().distanceToPoint(new Vector2(-2, 2))).toBe(2);
  });

  it("intersects, unions and translates", () => {
    const overlap = box().intersect(new Box2(new Vector2(1, -1), new Vector2(5, 3)));
    expect([overlap.min.toArray(), overlap.max.toArray()]).toEqual([[1, 0], [2, 3]]);
    expect(box().intersect(new Box2(new Vector2(5, 5), new Vector2(6, 6))).isEmpty()).toBe(true);
    const union = box().union(new Box2(new Vector2(-1, 1), new Vector2(1, 9)));
    expect([union.min.toArray(), union.max.toArray()]).toEqual([[-1, 0], [2, 9]]);
    expect(box().union(new Box2()).equals(box())).toBe(true);
    expect(new Box2().union(box()).equals(box())).toBe(true);
    const moved = box().translate(new Vector2(10, -1));
    expect([moved.min.toArray(), moved.max.toArray()]).toEqual([[10, -1], [12, 3]]);
  });

  it("copies and clones without sharing corners", () => {
    const original = box();
    const clone = original.clone();
    expect(clone.equals(original)).toBe(true);
    expect(clone.min).not.toBe(original.min);
    clone.min.x = -9;
    expect(original.min.x).toBe(0);
    expect(clone.equals(original)).toBe(false);
    expect(new Box2().copy(original).equals(original)).toBe(true);
    expect(new Box2().set(new Vector2(0, 0), new Vector2(2, 4)).equals(original)).toBe(true);
  });
});

describe("mutable Line3", () => {
  const segment = () => new Line3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));

  it("has live endpoints and returns the receiver from mutators", () => {
    const line = new Line3();
    expect(line.isLine3).toBe(true);
    expect(line.set(new Vector3(1, 2, 3), new Vector3(4, 5, 6))).toBe(line);
    line.start.copy(new Vector3(0, 0, 0));
    line.end.x = 10;
    expect([line.start.toArray(), line.end.toArray()]).toEqual([[0, 0, 0], [10, 5, 6]]);
  });

  it("reports centre, delta, length and points along the segment", () => {
    const line = new Line3(new Vector3(1, 1, 1), new Vector3(4, 5, 1));
    expect(line.getCenter(new Vector3()).toArray()).toEqual([2.5, 3, 1]);
    expect(line.delta(new Vector3()).toArray()).toEqual([3, 4, 0]);
    expect(line.distance()).toBe(5);
    expect(line.distanceSq()).toBe(25);
    expect(line.at(0, new Vector3()).toArray()).toEqual([1, 1, 1]);
    expect(line.at(1, new Vector3()).toArray()).toEqual([4, 5, 1]);
    expect(line.at(0.5, new Vector3()).toArray()).toEqual([2.5, 3, 1]);
    expect(line.at(2, new Vector3()).toArray()).toEqual([7, 9, 1]);
  });

  it("finds the closest point on the line and on the segment", () => {
    // Projecting (6, 3, 0) onto the X axis lands at x = 6, which is 1.5 segment lengths along.
    expect(segment().closestPointToPointParameter(new Vector3(6, 3, 0))).toBe(1.5);
    expect(segment().closestPointToPointParameter(new Vector3(6, 3, 0), true)).toBe(1);
    expect(segment().closestPointToPointParameter(new Vector3(-2, 3, 0), true)).toBe(0);
    expect(segment().closestPointToPointParameter(new Vector3(1, -7, 2))).toBe(0.25);
    expect(segment().closestPointToPoint(new Vector3(6, 3, 0), false, new Vector3()).toArray()).toEqual([6, 0, 0]);
    expect(segment().closestPointToPoint(new Vector3(6, 3, 0), true, new Vector3()).toArray()).toEqual([4, 0, 0]);
  });

  it("treats a zero-length segment as a point", () => {
    const point = new Line3(new Vector3(1, 1, 1), new Vector3(1, 1, 1));
    expect(point.closestPointToPointParameter(new Vector3(2, 0, 0))).toBe(0);
    expect(point.closestPointToPointParameter(new Vector3(2, 0, 0), true)).toBe(0);
    expect(point.closestPointToPoint(new Vector3(2, 0, 0), true, new Vector3()).toArray()).toEqual([1, 1, 1]);
    expect(point.distance()).toBe(0);
  });

  describe("distanceSqToLine3", () => {
    it("finds the closest points of two skew segments", () => {
      const a = new Line3(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
      const b = new Line3(new Vector3(1, 1, -1), new Vector3(1, 1, 1));
      const onA = new Vector3(), onB = new Vector3();
      expect(a.distanceSqToLine3(b, onA, onB)).toBe(1);
      expect([onA.toArray(), onB.toArray()]).toEqual([[1, 0, 0], [1, 1, 0]]);
    });

    it("is zero for crossing segments and uses the end points when the segments are apart", () => {
      const a = new Line3(new Vector3(-1, 0, 0), new Vector3(1, 0, 0));
      expect(a.distanceSqToLine3(new Line3(new Vector3(0, -1, 0), new Vector3(0, 1, 0)))).toBe(0);
      // Collinear but separated: the nearest points are the facing ends, 2 apart.
      const onA = new Vector3(), onB = new Vector3();
      expect(a.distanceSqToLine3(new Line3(new Vector3(3, 0, 0), new Vector3(5, 0, 0)), onA, onB)).toBe(4);
      expect([onA.toArray(), onB.toArray()]).toEqual([[1, 0, 0], [3, 0, 0]]);
    });

    it("handles parallel segments", () => {
      const a = new Line3(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
      // Overlapping in x, offset by 2 in y: distance 2 everywhere along the overlap.
      expect(a.distanceSqToLine3(new Line3(new Vector3(1, 2, 0), new Vector3(3, 2, 0)))).toBe(4);
      // Not overlapping: nearest ends (2, 0, 0) and (3, 2, 0) are sqrt(5) apart.
      const onA = new Vector3(), onB = new Vector3();
      expect(a.distanceSqToLine3(new Line3(new Vector3(3, 2, 0), new Vector3(5, 2, 0)), onA, onB)).toBe(5);
      expect([onA.toArray(), onB.toArray()]).toEqual([[2, 0, 0], [3, 2, 0]]);
    });

    it("handles one or two zero-length segments", () => {
      const point = new Line3(new Vector3(1, 3, 0), new Vector3(1, 3, 0));
      const a = new Line3(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
      const onA = new Vector3(), onB = new Vector3();
      expect(a.distanceSqToLine3(point, onA, onB)).toBe(9);
      expect([onA.toArray(), onB.toArray()]).toEqual([[1, 0, 0], [1, 3, 0]]);
      expect(point.distanceSqToLine3(a, onA, onB)).toBe(9);
      expect([onA.toArray(), onB.toArray()]).toEqual([[1, 3, 0], [1, 0, 0]]);
      const other = new Line3(new Vector3(4, 7, 0), new Vector3(4, 7, 0));
      expect(point.distanceSqToLine3(other)).toBe(25); // 3-4-5
    });

    it("agrees with a brute-force search and is symmetric", () => {
      const random = mulberry(21);
      const vector = () => new Vector3(random() * 8 - 4, random() * 8 - 4, random() * 8 - 4);
      for (let trial = 0; trial < 40; trial += 1) {
        const a = new Line3(vector(), vector()), b = new Line3(vector(), vector());
        const onA = new Vector3(), onB = new Vector3();
        const result = a.distanceSqToLine3(b, onA, onB);
        expect(b.distanceSqToLine3(a)).toBeCloseTo(result, 9);
        // The reported points lie on their segments and are the stated distance apart.
        expect(onA.distanceToSquared(onB)).toBeCloseTo(result, 9);
        expect(a.closestPointToPoint(onA, true, new Vector3()).distanceTo(onA)).toBeLessThan(1e-9);
        expect(b.closestPointToPoint(onB, true, new Vector3()).distanceTo(onB)).toBeLessThan(1e-9);
        let best = Infinity;
        const p = new Vector3(), q = new Vector3();
        for (let i = 0; i <= 60; i += 1) for (let j = 0; j <= 60; j += 1) {
          best = Math.min(best, a.at(i / 60, p).distanceToSquared(b.at(j / 60, q)));
        }
        // No sampled pair is closer, and the grid minimum is near the exact one.
        expect(result).toBeLessThanOrEqual(best + 1e-9);
        expect(best - result).toBeLessThan(0.6);
      }
    });
  });

  it("is accepted by the mutable Plane without a cast", () => {
    const plane = new Plane().setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), new Vector3(0, 2, 0));
    const target = new Vector3();
    expect(plane.intersectLine(new Line3(new Vector3(0, 0, 0), new Vector3(0, 5, 0)), target)).toBe(target);
    expect(target.toArray()).toEqual([0, 2, 0]);
    expect(plane.intersectsLine(new Line3(new Vector3(0, 0, 0), new Vector3(0, 5, 0)))).toBe(true);
    expect(plane.intersectLine(new Line3(new Vector3(0, 3, 0), new Vector3(0, 5, 0)), target)).toBeNull();
  });

  it("transforms, compares, clones and converts to and from the immutable class", () => {
    const line = new Line3(new Vector3(1, 0, 0), new Vector3(0, 1, 0));
    line.applyMatrix4(new Matrix4().makeTranslation(1, 2, 3));
    expect([line.start.toArray(), line.end.toArray()]).toEqual([[2, 2, 3], [1, 3, 3]]);
    const clone = line.clone();
    expect(clone.equals(line)).toBe(true);
    expect(clone.start).not.toBe(line.start);
    clone.end.z = 0;
    expect(clone.equals(line)).toBe(false);
    expect(new Line3().copy(line).equals(line)).toBe(true);

    const frozen = line.toImmutable();
    expect(frozen).toBeInstanceOf(ImmutableLine3);
    expect([frozen.start.x, frozen.start.y, frozen.start.z, frozen.end.x, frozen.end.y, frozen.end.z]).toEqual([2, 2, 3, 1, 3, 3]);
    const back = new Line3().fromImmutable(new ImmutableLine3(new ImmutableVector3(1, 2, 3), new ImmutableVector3(4, 5, 6)));
    expect([back.start.toArray(), back.end.toArray()]).toEqual([[1, 2, 3], [4, 5, 6]]);
  });
});

describe("mutable Spherical", () => {
  it("defaults to radius 1 at the north pole and mutates in place", () => {
    const s = new Spherical();
    expect([s.radius, s.phi, s.theta]).toEqual([1, 0, 0]);
    expect(s.set(2, 1, 0.5)).toBe(s);
    s.theta += 0.25;
    expect([s.radius, s.phi, s.theta]).toEqual([2, 1, 0.75]);
  });

  it("converts the axes: phi from +Y, theta from +Z towards +X", () => {
    const of = (x: number, y: number, z: number) => { const s = new Spherical().setFromCartesianCoords(x, y, z); return [s.radius, s.phi, s.theta]; };
    expectClose(of(0, 3, 0), [3, 0, 0], 12);
    expectClose(of(0, -3, 0), [3, Math.PI, 0], 12);
    expectClose(of(0, 0, 2), [2, Math.PI / 2, 0], 12);
    expectClose(of(2, 0, 0), [2, Math.PI / 2, Math.PI / 2], 12);
    expectClose(of(-2, 0, 0), [2, Math.PI / 2, -Math.PI / 2], 12);
    expectClose(of(0, 0, -2), [2, Math.PI / 2, Math.PI], 12);
    expect(of(0, 0, 0)).toEqual([0, 0, 0]);
  });

  it("round-trips with Vector3.setFromSpherical", () => {
    const random = mulberry(5);
    for (let i = 0; i < 50; i += 1) {
      const point = new Vector3(random() * 10 - 5, random() * 10 - 5, random() * 10 - 5);
      const back = new Vector3().setFromSpherical(new Spherical().setFromVector3(point));
      expectClose(back.toArray(), point.toArray(), 10);
    }
  });

  it("makeSafe keeps phi off both poles and leaves the rest alone", () => {
    const north = new Spherical(2, 0, 7).makeSafe();
    expect([north.radius, north.phi, north.theta]).toEqual([2, 0.000001, 7]);
    const south = new Spherical(2, 4, -7).makeSafe();
    expect(south.phi).toBeCloseTo(Math.PI - 0.000001, 12);
    expect(south.theta).toBe(-7);
    expect(new Spherical(2, 1, 1).makeSafe().phi).toBe(1);
  });

  it("copies, clones and converts to and from the immutable class", () => {
    const s = new Spherical(2, 1, 0.5);
    const clone = s.clone();
    expect(clone).not.toBe(s);
    expect([clone.radius, clone.phi, clone.theta]).toEqual([2, 1, 0.5]);
    clone.radius = 9;
    expect(s.radius).toBe(2);
    expect(new Spherical().copy(s).phi).toBe(1);
    const frozen = s.toImmutable();
    expect(frozen).toBeInstanceOf(ImmutableSpherical);
    expect([frozen.radius, frozen.phi, frozen.theta]).toEqual([2, 1, 0.5]);
    expect(new Spherical().fromImmutable(new ImmutableSpherical(3, 0.2, 0.4)).theta).toBe(0.4);
  });
});

describe("mutable Cylindrical", () => {
  it("defaults to radius 1 on the +Z side and mutates in place", () => {
    const c = new Cylindrical();
    expect([c.radius, c.theta, c.y]).toEqual([1, 0, 0]);
    expect(c.set(2, 1, 3)).toBe(c);
    c.y += 1;
    expect([c.radius, c.theta, c.y]).toEqual([2, 1, 4]);
  });

  it("converts from Cartesian coordinates", () => {
    const c = new Cylindrical().setFromCartesianCoords(3, 5, 4);
    expectClose([c.radius, c.theta, c.y], [5, Math.atan2(3, 4), 5], 12);
    const onAxis = new Cylindrical().setFromCartesianCoords(0, 7, 0);
    expect([onAxis.radius, onAxis.theta, onAxis.y]).toEqual([0, 0, 7]);
    const side = new Cylindrical().setFromVector3(new Vector3(2, -1, 0));
    expectClose([side.radius, side.theta, side.y], [2, Math.PI / 2, -1], 12);
  });

  it("round-trips with Vector3.setFromCylindrical", () => {
    const random = mulberry(9);
    for (let i = 0; i < 50; i += 1) {
      const point = new Vector3(random() * 10 - 5, random() * 10 - 5, random() * 10 - 5);
      const back = new Vector3().setFromCylindrical(new Cylindrical().setFromVector3(point));
      expectClose(back.toArray(), point.toArray(), 10);
    }
  });

  it("copies, clones and converts to and from the immutable class", () => {
    const c = new Cylindrical(2, 1, 3);
    const clone = c.clone();
    clone.radius = 9;
    expect(c.radius).toBe(2);
    expect(new Cylindrical().copy(c).y).toBe(3);
    const frozen = c.toImmutable();
    expect(frozen).toBeInstanceOf(ImmutableCylindrical);
    expect([frozen.radius, frozen.theta, frozen.y]).toEqual([2, 1, 3]);
    expect(new Cylindrical().fromImmutable(new ImmutableCylindrical(4, 0.5, -2)).theta).toBe(0.5);
  });
});

describe("mutable SphericalHarmonics3", () => {
  const filled = () => new SphericalHarmonics3().fromArray(Array.from({ length: 27 }, (_, i) => (i + 1) / 10));

  it("starts with nine zero coefficients", () => {
    const sh = new SphericalHarmonics3();
    expect(sh.isSphericalHarmonics3).toBe(true);
    expect(sh.coefficients).toHaveLength(9);
    expect(sh.toArray()).toEqual(new Array(27).fill(0));
  });

  it("evaluates the basis functions", () => {
    // At +Y: x = z = 0, y = 1. Band 2: 3z^2 - 1 = -1 and x^2 - y^2 = -1.
    expectClose(SphericalHarmonics3.getBasisAt(new Vector3(0, 1, 0), []),
      [0.282095, 0.488603, 0, 0, 0, 0, -0.315392, 0, -0.546274], 12);
    // At +Z: 3z^2 - 1 = 2.
    expectClose(SphericalHarmonics3.getBasisAt(new Vector3(0, 0, 1), []),
      [0.282095, 0, 0.488603, 0, 0, 0, 0.630784, 0, 0], 12);
    const target: number[] = [];
    expect(SphericalHarmonics3.getBasisAt(new Vector3(1, 0, 0), target)).toBe(target);
  });

  it("constant light: radiance is c0 * Y00 and irradiance is pi times the radiance", () => {
    const sh = new SphericalHarmonics3();
    sh.coefficients[0]!.set(1, 2, 3);
    for (const normal of [new Vector3(0, 1, 0), new Vector3(1, 0, 0), new Vector3(0.6, 0, -0.8)]) {
      expectClose(sh.getAt(normal, new Vector3()).toArray(), [0.282095, 0.56419, 0.846285], 12);
      expectClose(sh.getIrradianceAt(normal, new Vector3()).toArray(), [0.886227, 1.772454, 2.658681], 12);
    }
    // A uniform radiance L lights a surface with irradiance pi * L.
    expect(0.886227 / 0.282095).toBeCloseTo(Math.PI, 5);
  });

  it("a band-1 coefficient gives a cosine lobe along its axis", () => {
    const sh = new SphericalHarmonics3();
    sh.coefficients[1]!.set(1, 1, 1); // the y term
    expect(sh.getAt(new Vector3(0, 1, 0), new Vector3()).x).toBeCloseTo(0.488603, 12);
    expect(sh.getAt(new Vector3(0, -1, 0), new Vector3()).x).toBeCloseTo(-0.488603, 12);
    expect(sh.getAt(new Vector3(1, 0, 0), new Vector3()).x).toBeCloseTo(0, 12);
    expect(sh.getIrradianceAt(new Vector3(0, 1, 0), new Vector3()).x).toBeCloseTo(1.023328, 12); // 2 * 0.511664
  });

  it("agrees with the immutable class for arbitrary coefficients and directions", () => {
    const random = mulberry(13);
    const data = Array.from({ length: 27 }, () => random() * 4 - 2);
    const mutable = new SphericalHarmonics3().fromArray(data);
    const immutable = ImmutableSphericalHarmonics3.fromArray(data);
    for (let i = 0; i < 25; i += 1) {
      const n = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const frozenNormal = new ImmutableVector3(n.x, n.y, n.z);
      const radiance = immutable.getAt(frozenNormal), irradiance = immutable.getIrradianceAt(frozenNormal);
      expectClose(mutable.getAt(n, new Vector3()).toArray(), [radiance.x, radiance.y, radiance.z], 12);
      expectClose(mutable.getIrradianceAt(n, new Vector3()).toArray(), [irradiance.x, irradiance.y, irradiance.z], 12);
    }
  });

  it("is linear: add, addScaledSH, scale and lerp act on every coefficient", () => {
    const a = filled(), b = filled().scale(2);
    expectClose(b.toArray(), a.toArray().map((v) => v * 2), 12);
    expectClose(a.clone().add(b).toArray(), a.toArray().map((v) => v * 3), 12);
    expectClose(a.clone().addScaledSH(b, -0.5).toArray(), new Array(27).fill(0), 12);
    expectClose(a.clone().lerp(new SphericalHarmonics3(), 0.25).toArray(), a.toArray().map((v) => v * 0.75), 12);
    expect(a.clone().lerp(b, 0).equals(a)).toBe(true);
    // Evaluation is linear in the coefficients.
    const n = new Vector3(1, 2, 3).normalize();
    const sum = a.clone().add(b).getAt(n, new Vector3());
    const parts = a.getAt(n, new Vector3()).add(b.getAt(n, new Vector3()));
    expectClose(sum.toArray(), parts.toArray(), 12);
  });

  it("mutates in place and returns the receiver", () => {
    const sh = filled();
    expect(sh.scale(2)).toBe(sh);
    expect(sh.add(filled())).toBe(sh);
    expect(sh.zero()).toBe(sh);
    expect(sh.toArray()).toEqual(new Array(27).fill(0));
  });

  it("reads and writes flat arrays with an offset", () => {
    const sh = filled();
    expect(sh.coefficients[0]!.toArray()).toEqual([0.1, 0.2, 0.3]);
    expect(sh.coefficients[8]!.toArray()).toEqual([2.5, 2.6, 2.7]);
    expect(sh.toArray([9, 9], 2).slice(0, 6)).toEqual([9, 9, 0.1, 0.2, 0.3, 0.4]);
    expect(new SphericalHarmonics3().fromArray([7, ...sh.toArray()], 1).equals(sh)).toBe(true);
  });

  it("copies, clones and converts to and from the immutable class", () => {
    const sh = filled();
    const clone = sh.clone();
    expect(clone.equals(sh)).toBe(true);
    expect(clone.coefficients[0]).not.toBe(sh.coefficients[0]);
    clone.coefficients[0]!.x = 99;
    expect(sh.coefficients[0]!.x).toBe(0.1);
    expect(clone.equals(sh)).toBe(false);
    expect(new SphericalHarmonics3().copy(sh).equals(sh)).toBe(true);
    expect(new SphericalHarmonics3().set(sh.coefficients).equals(sh)).toBe(true);
    const frozen = sh.toImmutable();
    expect(frozen).toBeInstanceOf(ImmutableSphericalHarmonics3);
    expect(frozen.toArray()).toEqual(sh.toArray());
    expect(new SphericalHarmonics3().fromImmutable(frozen).equals(sh)).toBe(true);
  });
});

describe("FrustumArray", () => {
  // A symmetric 60 degree frustum, near 1 and far 10, looking down -Z from the camera position.
  const half = Math.tan(Math.PI / 6);
  const projection = (coordinateSystem = WebGLCoordinateSystem) =>
    new Matrix4().makePerspective(-half, half, half, -half, 1, 10, coordinateSystem);
  const viewAt = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z).invert();
  const stereo = () => new FrustumArray().setFromArrayCamera({
    cameras: [
      { projectionMatrix: projection(), matrixWorldInverse: viewAt(0, 0, 5) },
      { projectionMatrix: projection(), matrixWorldInverse: viewAt(100, 0, 5) }
    ]
  });

  it("takes an Aura3D ArrayCamera, reading each entry's camera", () => {
    const left = new PerspectiveCamera({ aspect: 1, fovYRadians: Math.PI / 3, near: 1, far: 10 });
    const right = new PerspectiveCamera({ aspect: 1, fovYRadians: Math.PI / 3, near: 1, far: 10 });
    left.transform.setPosition(0, 0, 5);
    right.transform.setPosition(100, 0, 5);
    const array = createArrayCamera([
      { camera: left, viewport: { x: 0, y: 0, width: 0.5, height: 1 } },
      { camera: right, viewport: { x: 0.5, y: 0, width: 0.5, height: 1 } }
    ]);
    array.views(200, 100);
    const frustums = new FrustumArray().setFromArrayCamera(array);
    expect(frustums.length).toBe(2);
    expect(frustums.containsPoint(new Vector3(0, 0, 0))).toBe(true);
    expect(frustums.containsPoint(new Vector3(100, 0, 0))).toBe(true);
    expect(frustums.containsPoint(new Vector3(50, 0, 0))).toBe(false);
    expect(frustums.getFrustum(1)!.containsPoint(new Vector3(0, 0, 0))).toBe(false);
  });

  it("answers false for every test before any camera is set", () => {
    const frustums = new FrustumArray();
    expect(frustums.length).toBe(0);
    expect(frustums.coordinateSystem).toBe(WebGLCoordinateSystem);
    expect(frustums.containsPoint(new Vector3())).toBe(false);
    expect(frustums.intersectsSphere(new Sphere(new Vector3(), 1e9))).toBe(false);
    expect(frustums.getFrustum(0)).toBeUndefined();
  });

  it("reports a point visible when any one camera sees it", () => {
    const frustums = stereo();
    expect(frustums.length).toBe(2);
    expect(frustums.containsPoint(new Vector3(0, 0, 0))).toBe(true);    // 5 in front of camera 0
    expect(frustums.containsPoint(new Vector3(100, 0, 0))).toBe(true);  // 5 in front of camera 1
    expect(frustums.containsPoint(new Vector3(50, 0, 0))).toBe(false);  // far outside both
    expect(frustums.containsPoint(new Vector3(0, 0, 10))).toBe(false);  // behind camera 0
    expect(frustums.containsPoint(new Vector3(0, 0, 4.5))).toBe(false); // closer than the near plane
    expect(frustums.containsPoint(new Vector3(0, 0, -5.5))).toBe(false); // beyond the far plane (10.5 away)
    // Each frustum alone sees only its own point.
    expect(frustums.getFrustum(0)!.containsPoint(new Vector3(100, 0, 0))).toBe(false);
    expect(frustums.getFrustum(1)!.containsPoint(new Vector3(100, 0, 0))).toBe(true);
    expect(frustums.getFrustum(2)).toBeUndefined();
    expect(frustums.getFrustum(-1)).toBeUndefined();
  });

  it("respects the side planes: at 5 units the half-width is 5 * tan(30 degrees)", () => {
    const frustums = stereo();
    const edge = 5 * half; // 2.8868
    expect(frustums.containsPoint(new Vector3(edge - 0.01, 0, 0))).toBe(true);
    expect(frustums.containsPoint(new Vector3(edge + 0.01, 0, 0))).toBe(false);
    expect(frustums.containsPoint(new Vector3(0, -(edge + 0.01), 0))).toBe(false);
  });

  it("tests spheres, boxes and objects against every camera", () => {
    const frustums = stereo();
    expect(frustums.intersectsSphere(new Sphere(new Vector3(5, 0, 0), 1))).toBe(false);
    expect(frustums.intersectsSphere(new Sphere(new Vector3(5, 0, 0), 3))).toBe(true);
    expect(frustums.intersectsSphere(new Sphere(new Vector3(100, 0, 0), 0.1))).toBe(true);
    expect(frustums.intersectsBox(new Box3(new Vector3(99, -1, -1), new Vector3(101, 1, 1)))).toBe(true);
    expect(frustums.intersectsBox(new Box3(new Vector3(49, -1, -1), new Vector3(51, 1, 1)))).toBe(false);
    const object = (x: number) => ({
      matrixWorld: new Matrix4().makeTranslation(x, 0, 0),
      boundingSphere: new Sphere(new Vector3(0, 0, 0), 0.5)
    });
    expect(frustums.intersectsObject(object(100))).toBe(true);
    expect(frustums.intersectsObject(object(50))).toBe(false);
    const sprite = (x: number) => ({ center: new Vector2(0.5, 0.5), matrixWorld: new Matrix4().makeTranslation(x, 0, 0) });
    expect(frustums.intersectsSprite(sprite(0))).toBe(true);
    expect(frustums.intersectsSprite(sprite(50))).toBe(false);
  });

  it("accepts a combined view-projection matrix, Aura3D's viewMatrix name and plain arrays", () => {
    const combined = new Matrix4().multiplyMatrices(projection(), viewAt(0, 0, 5));
    const probes = [new Vector3(0, 0, 0), new Vector3(2.8, 0, 0), new Vector3(3, 0, 0), new Vector3(0, 0, 4.5), new Vector3(0, 0, -5.5)];
    const expected = [true, true, false, false, false];
    const forms = [
      { viewProjectionMatrix: combined },
      { viewProjectionMatrix: Array.from(combined.elements) },
      { projectionMatrix: projection(), viewMatrix: viewAt(0, 0, 5) },
      { projectionMatrix: new Float32Array(projection().elements), viewMatrix: new Float32Array(viewAt(0, 0, 5).elements) }
    ];
    for (const view of forms) {
      const frustums = new FrustumArray().setFromArrayCamera({ cameras: [view] });
      expect(probes.map((point) => frustums.containsPoint(point))).toEqual(expected);
    }
  });

  it("reads a zero-to-one depth projection when told the coordinate system", () => {
    const view = { projectionMatrix: projection(WebGPUCoordinateSystem), matrixWorldInverse: new Matrix4() };
    const probes = [new Vector3(0, 0, -0.5), new Vector3(0, 0, -1.5), new Vector3(0, 0, -11)];
    const viaCamera = new FrustumArray().setFromArrayCamera({ cameras: [view], coordinateSystem: WebGPUCoordinateSystem });
    expect(probes.map((point) => viaCamera.containsPoint(point))).toEqual([false, true, false]);
    const viaProperty = new FrustumArray();
    viaProperty.coordinateSystem = WebGPUCoordinateSystem;
    viaProperty.setFromArrayCamera({ cameras: [view] });
    expect(probes.map((point) => viaProperty.containsPoint(point))).toEqual([false, true, false]);
    // Read with the wrong convention, the near plane sits at half the distance: 0.75 is wrongly accepted.
    const wrong = new FrustumArray().setFromArrayCamera({ cameras: [view] });
    expect(wrong.containsPoint(new Vector3(0, 0, -0.75))).toBe(true);
    expect(viaCamera.containsPoint(new Vector3(0, 0, -0.75))).toBe(false);
  });

  it("forgets views that a later, shorter camera array no longer has", () => {
    const frustums = stereo();
    frustums.setFromArrayCamera({ cameras: [{ projectionMatrix: projection(), matrixWorldInverse: viewAt(0, 0, 5) }] });
    expect(frustums.length).toBe(1);
    expect(frustums.getFrustum(1)).toBeUndefined();
    expect(frustums.containsPoint(new Vector3(100, 0, 0))).toBe(false);
    frustums.setFromArrayCamera({ cameras: [] });
    expect(frustums.containsPoint(new Vector3(0, 0, 0))).toBe(false);
  });

  it("copies and clones into independent frustums", () => {
    const frustums = stereo();
    frustums.coordinateSystem = WebGPUCoordinateSystem;
    const clone = frustums.clone();
    expect(clone.length).toBe(2);
    expect(clone.coordinateSystem).toBe(WebGPUCoordinateSystem);
    expect(clone.getFrustum(0)).not.toBe(frustums.getFrustum(0));
    expect(clone.containsPoint(new Vector3(100, 0, 0))).toBe(true);
    frustums.setFromArrayCamera({ cameras: [] });
    expect(clone.containsPoint(new Vector3(100, 0, 0))).toBe(true);
    expect(new FrustumArray().copy(clone).containsPoint(new Vector3(0, 0, 0))).toBe(true);
  });

  it("takes Aura3D scene cameras as they are (projectionMatrix and viewMatrix as 16-number arrays)", () => {
    const cameraAt = (x: number, clipRange?: "zero-to-one") => {
      const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 1, far: 10, ...(clipRange ? { depth: { clipRange } } : {}) });
      camera.transform.setPosition(x, 0, 5);
      camera.updateCameraMatrices();
      return camera;
    };
    const left = cameraAt(0);
    const right = cameraAt(100);
    const frustums = new FrustumArray().setFromArrayCamera({
      cameras: [left, right].map(({ projectionMatrix, viewMatrix }) => ({ projectionMatrix, viewMatrix }))
    });
    const seen = (x: number, y: number, z: number) => frustums.containsPoint(new Vector3(x, y, z));
    expect(seen(0, 0, 0)).toBe(true);      // 5 in front of the first camera
    expect(seen(100, 0, 0)).toBe(true);    // 5 in front of the second
    expect(seen(50, 0, 0)).toBe(false);    // outside both
    expect(seen(0, 0, 10)).toBe(false);    // behind the first camera
    expect(seen(0, 0, 4.5)).toBe(false);   // 0.5 away: nearer than the near plane at 1
    expect(seen(0, 0, -5.5)).toBe(false);  // 10.5 away: past the far plane at 10
    // A camera object can also be passed directly, using its combined matrix.
    const combined = new FrustumArray().setFromArrayCamera({ cameras: [left] });
    expect([combined.containsPoint(new Vector3(0, 0, 0)), combined.containsPoint(new Vector3(0, 0, 4.5))]).toEqual([true, false]);
    // A camera with a zero-to-one depth range needs the matching coordinate system: a point 0.75 in front of
    // it is inside the near plane and must be rejected.
    const zeroToOne = cameraAt(0, "zero-to-one");
    const matched = new FrustumArray().setFromArrayCamera({ cameras: [zeroToOne], coordinateSystem: WebGPUCoordinateSystem });
    expect(matched.containsPoint(new Vector3(0, 0, 4.25))).toBe(false);
    expect(matched.containsPoint(new Vector3(0, 0, 0))).toBe(true);
    const mismatched = new FrustumArray().setFromArrayCamera({ cameras: [zeroToOne] });
    expect(mismatched.containsPoint(new Vector3(0, 0, 4.25))).toBe(true); // wrong convention: near plane read at half the distance
  });

  it("the stereo example of the API documentation gives the documented answer", () => {
    const projection = new Matrix4().makePerspective(-0.1, 0.1, 0.1, -0.1, 0.1, 100);
    const leftEye = { projectionMatrix: projection, viewMatrix: new Matrix4().makeTranslation(0.032, 0, 0) };
    const rightEye = { projectionMatrix: projection, viewMatrix: new Matrix4().makeTranslation(-0.032, 0, 0) };
    const frustums = new FrustumArray().setFromArrayCamera({ cameras: [leftEye, rightEye] });
    expect(frustums.intersectsSphere(new Sphere(new Vector3(0, 0, -3), 0.5))).toBe(true);
    expect(frustums.length).toBe(2);
    expect(frustums.intersectsSphere(new Sphere(new Vector3(0, 0, 3), 0.5))).toBe(false); // behind both eyes
  });

  it("rejects a view without enough matrices", () => {
    expect(() => new FrustumArray().setFromArrayCamera({ cameras: [{ projectionMatrix: projection() }] })).toThrow(TypeError);
    expect(() => new FrustumArray().setFromArrayCamera({ cameras: [{}] })).toThrow(/viewProjectionMatrix/);
  });
});
