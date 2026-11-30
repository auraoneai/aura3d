import { afterEach, describe, expect, it, vi } from "vitest";
import { Matrix4, Vector3 } from "../../../packages/math/src";
import { Bounds3 } from "../../../packages/scene/src/Bounds";
import { invertMat4, lookAtMat4, multiplyMat4, perspectiveMat4, transformPoint, type Mat4, type Vec3 } from "../../../packages/scene/src/MathTypes";
import { invertMat4Direct, isIndexedNumberList, multiplyMat4Direct, transformBoxInto, transformPointDirect } from "../../../packages/scene/src/mat4Direct";

/**
 * Parity step 3b: `multiplyMat4`, `invertMat4`, `transformPoint` and `Bounds3.transform` no longer build `Matrix4` and
 * `Vector3` objects for plain arrays and float typed arrays (packages/scene/src/mat4Direct.ts). They run for every item
 * of every frame. The results must be the same doubles, bit for bit, and the same errors: these cases compare against
 * the `Matrix4` implementation directly.
 */
afterEach(() => { vi.restoreAllMocks(); });

/** Deterministic pseudo-random numbers (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const viaMatrix4 = {
  multiply: (a: ArrayLike<number>, b: ArrayLike<number>): number[] => [...new Matrix4([...Array.from(a)] as Mat4).multiply(new Matrix4([...Array.from(b)] as Mat4)).elements],
  inverse: (m: ArrayLike<number>): number[] => [...new Matrix4([...Array.from(m)] as Mat4).inverse().elements],
  point: (m: ArrayLike<number>, p: ArrayLike<number>): number[] => new Matrix4([...Array.from(m)] as Mat4).transformPoint(new Vector3(p[0], p[1], p[2])).toArray(),
  /** `Bounds3.transform` as it was written before: eight corners, each through `Matrix4.transformPoint`. */
  box(min: Vec3, max: Vec3, m: ArrayLike<number>): { min: number[]; max: number[] } {
    const corners: Vec3[] = [
      [min[0], min[1], min[2]], [max[0], min[1], min[2]], [min[0], max[1], min[2]], [min[0], min[1], max[2]],
      [max[0], max[1], min[2]], [max[0], min[1], max[2]], [min[0], max[1], max[2]], [max[0], max[1], max[2]]
    ];
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const corner of corners) {
      const p = viaMatrix4.point(m, corner);
      lo = [Math.min(lo[0]!, p[0]!), Math.min(lo[1]!, p[1]!), Math.min(lo[2]!, p[2]!)];
      hi = [Math.max(hi[0]!, p[0]!), Math.max(hi[1]!, p[1]!), Math.max(hi[2]!, p[2]!)];
    }
    return { min: lo, max: hi };
  }
};

/** Same doubles, bit for bit (`Object.is` tells 0 from -0 and treats NaN as equal to NaN). */
function expectSameBits(actual: ArrayLike<number>, expected: ArrayLike<number>, label: string): void {
  expect(actual.length, `${label} length`).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    if (!Object.is(actual[i], expected[i])) throw new Error(`${label}[${i}]: ${String(actual[i])} is not ${String(expected[i])}`);
  }
}

function sampleMatrices(count: number, seed: number): Mat4[] {
  const next = random(seed);
  const out: Mat4[] = [];
  for (let i = 0; i < count; i += 1) {
    const kind = i % 4;
    if (kind === 0) out.push(Array.from({ length: 16 }, () => (next() - 0.5) * 20) as Mat4);
    else if (kind === 1) out.push(lookAtMat4([next() * 10 - 5, next() * 10, next() * 10 + 1], [next(), next(), next()], [0, 1, 0]));
    else if (kind === 2) out.push(perspectiveMat4(0.3 + next(), 0.5 + next() * 2, 0.01 + next(), 50 + next() * 1000));
    else {
      // A model matrix with tiny and huge scales.
      const s = [1e-6 + next() * 1e-3, 1 + next() * 1e4, 0.5 + next()];
      out.push([s[0]!, 0, 0, 0, 0, s[1]!, 0, 0, 0, 0, s[2]!, 0, next() * 100, next() * 100, next() * 100, 1]);
    }
  }
  return out;
}

describe("mat4Direct: the same doubles as the Matrix4 path", () => {
  const matrices = sampleMatrices(400, 0x5eed);

  it("multiplyMat4", () => {
    for (let i = 0; i + 1 < matrices.length; i += 1) {
      expectSameBits(multiplyMat4Direct(matrices[i]!, matrices[i + 1]!), viaMatrix4.multiply(matrices[i]!, matrices[i + 1]!), `multiply ${i}`);
      expectSameBits(multiplyMat4(matrices[i]!, matrices[i + 1]!), viaMatrix4.multiply(matrices[i]!, matrices[i + 1]!), `public multiply ${i}`);
    }
  });

  it("invertMat4, including the two errors", () => {
    let inverted = 0;
    for (let i = 0; i < matrices.length; i += 1) {
      let expected: number[] | undefined;
      let expectedError = "";
      try { expected = viaMatrix4.inverse(matrices[i]!); } catch (error) { expectedError = (error as Error).message; }
      if (expected) {
        inverted += 1;
        expectSameBits(invertMat4Direct(matrices[i]!), expected, `inverse ${i}`);
        expectSameBits(invertMat4(matrices[i]!), expected, `public inverse ${i}`);
      } else {
        expect(() => invertMat4Direct(matrices[i]!)).toThrow(expectedError);
      }
    }
    expect(inverted).toBeGreaterThan(300);
    const singular: Mat4 = [1, 2, 3, 4, 2, 4, 6, 8, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(() => viaMatrix4.inverse(singular)).toThrow("Matrix4 is singular.");
    expect(() => invertMat4(singular)).toThrow(RangeError);
    expect(() => invertMat4(singular)).toThrow("Matrix4 is singular.");
    const withNaN: Mat4 = [Number.NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(() => invertMat4(withNaN)).toThrow("Matrix4 is singular.");
    // A determinant that is finite and not zero, with a quotient that overflows.
    const overflow: Mat4 = [1e-200, 0, 0, 0, 0, 1e-200, 0, 0, 0, 0, 1e200, 0, 0, 0, 0, 1];
    let reference = "";
    try { viaMatrix4.inverse(overflow); } catch (error) { reference = (error as Error).message; }
    if (reference) expect(() => invertMat4(overflow)).toThrow(reference);
    else expectSameBits(invertMat4(overflow), viaMatrix4.inverse(overflow), "overflow inverse");
  });

  it("transformPoint, including a zero w, missing components and non-finite values", () => {
    const next = random(77);
    for (let i = 0; i < matrices.length; i += 1) {
      const point: Vec3 = [(next() - 0.5) * 50, (next() - 0.5) * 50, (next() - 0.5) * 50];
      expectSameBits(transformPointDirect(matrices[i]!, point), viaMatrix4.point(matrices[i]!, point), `point ${i}`);
      expectSameBits(transformPoint(matrices[i]!, point), viaMatrix4.point(matrices[i]!, point), `public point ${i}`);
    }
    const zeroW: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0];
    expectSameBits(transformPoint(zeroW, [1, 2, 3]), viaMatrix4.point(zeroW, [1, 2, 3]), "zero w");
    const identity: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expectSameBits(transformPoint(identity, [5] as unknown as Vec3), viaMatrix4.point(identity, [5]), "short point");
    expectSameBits(transformPoint(identity, [Number.NaN, -0, Infinity]), viaMatrix4.point(identity, [Number.NaN, -0, Infinity]), "non-finite point");
    expectSameBits(transformPoint(identity, [-0, -0, -0]), viaMatrix4.point(identity, [-0, -0, -0]), "negative zero");
  });

  it("accepts float typed arrays with the same result as the array of their values", () => {
    for (let i = 0; i < 40; i += 1) {
      const f32 = new Float32Array(matrices[i]!);
      const f64 = new Float64Array(matrices[i + 1]!);
      expectSameBits(multiplyMat4(f32 as unknown as Mat4, f64 as unknown as Mat4), viaMatrix4.multiply(f32, f64), `typed multiply ${i}`);
      expectSameBits(transformPoint(f32 as unknown as Mat4, new Float32Array([1, 2, 3]) as unknown as Vec3), viaMatrix4.point(f32, [1, 2, 3]), `typed point ${i}`);
      let expected: number[] | undefined;
      try { expected = viaMatrix4.inverse(f32); } catch { expected = undefined; }
      if (expected) expectSameBits(invertMat4(f32 as unknown as Mat4), expected, `typed inverse ${i}`);
    }
  });

  it("returns a new plain array each call and leaves its inputs untouched", () => {
    const a = matrices[0]!, b = matrices[1]!;
    const beforeA = [...a], beforeB = [...b];
    const first = multiplyMat4(a, b), second = multiplyMat4(a, b);
    expect(Array.isArray(first)).toBe(true);
    expect(first).toHaveLength(16);
    expect(first).not.toBe(second);
    expect(a).toEqual(beforeA);
    expect(b).toEqual(beforeB);
    expect(invertMat4(matrices[1]!)).not.toBe(matrices[1]);
  });
});

describe("Bounds3.transform", () => {
  it("gives the box of the eight transformed corners, bit for bit", () => {
    const matrices = sampleMatrices(200, 0xb0b);
    const next = random(5);
    for (let i = 0; i < matrices.length; i += 1) {
      const min: Vec3 = [(next() - 0.5) * 10, (next() - 0.5) * 10, (next() - 0.5) * 10];
      const max: Vec3 = [min[0] + next() * 5, min[1] + next() * 5, min[2] + next() * 5];
      const actual = new Bounds3(min, max).transform(matrices[i]!);
      const expected = viaMatrix4.box(min, max, matrices[i]!);
      expectSameBits(actual.min, expected.min, `box min ${i}`);
      expectSameBits(actual.max, expected.max, `box max ${i}`);
    }
  });

  it("keeps an empty box empty, returns a new box, and leaves the source untouched", () => {
    const identity: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1];
    const empty = new Bounds3().transform(identity);
    expect(empty.isEmpty()).toBe(true);
    expect(empty.min).toEqual([Infinity, Infinity, Infinity]);
    const source = new Bounds3([-1, -2, -3], [1, 2, 3]);
    const moved = source.transform(identity);
    expect(moved).not.toBe(source);
    expect(moved.min).toEqual([2, 2, 2]);
    expect(moved.max).toEqual([4, 6, 8]);
    expect(source.min).toEqual([-1, -2, -3]);
    expect(source.max).toEqual([1, 2, 3]);
    // A degenerate (single point) box is not empty.
    const point = new Bounds3([1, 1, 1], [1, 1, 1]).transform(identity);
    expect(point.min).toEqual([4, 5, 6]);
    expect(point.max).toEqual([4, 5, 6]);
  });

  it("transformBoxInto matches transformPointDirect on each corner", () => {
    const m = sampleMatrices(3, 9)[2]!;
    const outMin: Vec3 = [Infinity, Infinity, Infinity], outMax: Vec3 = [-Infinity, -Infinity, -Infinity];
    transformBoxInto(outMin, outMax, [-1, -1, -1], [1, 1, 1], m);
    const expected = viaMatrix4.box([-1, -1, -1], [1, 1, 1], m);
    expectSameBits(outMin, expected.min, "min");
    expectSameBits(outMax, expected.max, "max");
  });
});

describe("the tuple helpers build no Matrix4 for plain inputs", () => {
  it("multiplyMat4, invertMat4, transformPoint and Bounds3.transform do not call Matrix4 methods", () => {
    const multiply = vi.spyOn(Matrix4.prototype, "multiply");
    const inverse = vi.spyOn(Matrix4.prototype, "inverse");
    const point = vi.spyOn(Matrix4.prototype, "transformPoint");
    const m: Mat4 = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1];
    multiplyMat4(m, m);
    invertMat4(m);
    transformPoint(m, [1, 2, 3]);
    new Bounds3([-1, -1, -1], [1, 1, 1]).transform(m);
    multiplyMat4(new Float32Array(m) as unknown as Mat4, m);
    expect(multiply).not.toHaveBeenCalled();
    expect(inverse).not.toHaveBeenCalled();
    expect(point).not.toHaveBeenCalled();
  });

  it("any other input keeps the Matrix4 path, with its result", () => {
    expect(isIndexedNumberList([1, 2])).toBe(true);
    expect(isIndexedNumberList(new Float32Array(16))).toBe(true);
    expect(isIndexedNumberList(new Float64Array(16))).toBe(true);
    expect(isIndexedNumberList(new Int32Array(16))).toBe(false);
    expect(isIndexedNumberList(undefined)).toBe(false);
    expect(isIndexedNumberList({ length: 16 })).toBe(false);
    const multiply = vi.spyOn(Matrix4.prototype, "multiply");
    const m: Mat4 = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1];
    // A set iterates its values, as the Matrix4 constructor's spread reads them.
    const iterable = new Set([2, 0, 1, 3]) as unknown as Mat4;
    const reference = [...new Matrix4([...(iterable as unknown as Iterable<number>)] as unknown as Mat4).multiply(new Matrix4(m)).elements];
    multiply.mockClear();
    const result = multiplyMat4(iterable, m);
    expect(multiply).toHaveBeenCalledTimes(1);
    expectSameBits(result, reference, "iterable multiply");
  });
});
