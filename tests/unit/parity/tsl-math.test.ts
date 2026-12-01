import { describe, expect, it } from "vitest";
import { material, tsl } from "../../../packages/engine/src/agent-api/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { AuraRuntimeError } from "../../../packages/engine/src/agent-api/compiler/errors.js";
import { MockRenderDevice } from "../../../packages/rendering/src";

// three.js r187 parity, step 12: the math functions added to the `tsl` namespace. Each is checked numerically on the
// CPU reference (`tsl.evaluate`, which shares its arithmetic with constant folding) against an independent JavaScript
// computation, and for the text it lowers to in GLSL and WGSL. That both languages draw the CPU value is checked by
// tests/browser/parity-tsl-webgpu.spec.ts.

type Node = ReturnType<typeof tsl.float>;
const at = (node: Node, uv: readonly [number, number] = [0.3, 0.7]): number[] => [...tsl.evaluate(node, { uv }).value];
const close = (actual: readonly number[], expected: readonly number[], digits = 6): void => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, index) => expect(value, `component ${index}`).toBeCloseTo(expected[index]!, digits));
};
const codeOf = (fn: () => unknown): string | undefined => {
  try { fn(); } catch (error) { return error instanceof AuraRuntimeError ? error.code : `non-aura:${String(error)}`; }
  return undefined;
};
/** A node that is not a constant, so the operation is emitted and not folded away. */
const x = (): Node => tsl.uv().x;
const sources = (node: Node): { glsl: string; wgsl: string } => {
  const result = tsl.compile({ colorNode: tsl.vec3(0, 0, 0).add(node) });
  return { glsl: result.fragment, wgsl: result.wgsl!.fragment };
};

describe("tsl math: numeric results", () => {
  it("inverse trigonometric and hyperbolic functions", () => {
    close(at(tsl.asin(x())), [Math.asin(0.3)]);
    close(at(tsl.acos(x())), [Math.acos(0.3)]);
    close(at(tsl.atan(x())), [Math.atan(0.3)]);
    // Two arguments: the angle of the point (x, y), in all four quadrants.
    close(at(tsl.atan(1, -1)), [(3 * Math.PI) / 4]);
    close(at(tsl.atan(-1, -1)), [(-3 * Math.PI) / 4]);
    close(at(tsl.sinh(x())), [Math.sinh(0.3)]);
    close(at(tsl.cosh(x())), [Math.cosh(0.3)]);
    close(at(tsl.tanh(x())), [Math.tanh(0.3)]);
    close(at(tsl.asinh(x())), [Math.asinh(0.3)]);
    close(at(tsl.acosh(x().add(1))), [Math.acosh(1.3)]);
    close(at(tsl.atanh(x())), [Math.atanh(0.3)]);
    // Component-wise on vectors.
    close(at(tsl.asin(tsl.vec3(0, 0.5, 1))), [0, Math.PI / 6, Math.PI / 2]);
  });

  it("exponent, rounding and unit conversions", () => {
    close(at(tsl.exp2(3)), [8]);
    close(at(tsl.log2(8)), [3]);
    close(at(tsl.inverseSqrt(4)), [0.5]);
    close(at(tsl.trunc(tsl.vec3(-1.7, 1.7, 0.2))), [-1, 1, 0]);
    // Ties go to the even neighbour, as WGSL round does.
    close(at(tsl.round(tsl.vec4(0.5, 1.5, 2.5, -0.5))), [0, 2, 2, -0]);
    close(at(tsl.round(tsl.vec3(0.49, 0.51, -1.2))), [0, 1, -1]);
    close(at(tsl.degrees(Math.PI)), [180]);
    close(at(tsl.radians(180)), [Math.PI]);
    close(at(tsl.cbrt(tsl.vec3(-8, 27, 0.001))), [-2, 3, 0.1]);
    close(at(tsl.reciprocal(4)), [0.25]);
    close(at(tsl.pow2(-3)), [9]);
    close(at(tsl.pow3(-2)), [-8]);
    close(at(tsl.pow4(-2)), [16]);
    close(at(tsl.lengthSq(tsl.vec3(1, 2, 3))), [14]);
    close(at(tsl.difference(2, 5)), [3]);
    close(at(tsl.mixElement(0.25, 0, 4)), [1]);
    close(at(tsl.stepElement(0.6, 0.5)), [1]);
    close(at(tsl.smoothstepElement(0.5, 0, 1)), [0.5]);
    close([at(tsl.PI)[0]!, at(tsl.TWO_PI)[0]!, at(tsl.HALF_PI)[0]!], [Math.PI, 2 * Math.PI, Math.PI / 2]);
  });

  it("reflect, refract and faceForward follow their definitions", () => {
    // I - 2 dot(N, I) N
    close(at(tsl.reflect(tsl.vec3(1, -1, 0), tsl.vec3(0, 1, 0))), [1, 1, 0]);
    close(at(tsl.reflect(tsl.vec2(0.6, -0.8), tsl.vec2(0, 1))), [0.6, 0.8]);
    // Straight down through a flat surface is not bent.
    close(at(tsl.refract(tsl.vec3(0, -1, 0), tsl.vec3(0, 1, 0), 0.5)), [0, -1, 0]);
    // Snell: sin(out) = eta * sin(in). 0.6 in, eta 0.5, so 0.3 out.
    const bent = at(tsl.refract(tsl.vec3(0.6, -0.8, 0), tsl.vec3(0, 1, 0), 0.5));
    close(bent, [0.3, -Math.sqrt(1 - 0.09), 0]);
    expect(Math.hypot(...bent)).toBeCloseTo(1, 6);
    // eta * sin(in) above 1: total internal reflection gives the zero vector.
    close(at(tsl.refract(tsl.vec3(0.8, -0.6, 0), tsl.vec3(0, 1, 0), 1.5)), [0, 0, 0]);
    // N when dot(reference, incident) < 0, else -N.
    close(at(tsl.faceForward(tsl.vec3(0, 0, 1), tsl.vec3(0, 0, -1), tsl.vec3(0, 0, 1))), [0, 0, 1]);
    close(at(tsl.faceForward(tsl.vec3(0, 0, 1), tsl.vec3(0, 0, 1), tsl.vec3(0, 0, 1))), [-0, -0, -1]);
  });

  it("bitwise operations on ints, with whole numbers read as int literals", () => {
    expect(at(tsl.bitAnd(6, 3))).toEqual([2]);
    expect(at(tsl.bitOr(6, 3))).toEqual([7]);
    expect(at(tsl.bitXor(6, 3))).toEqual([5]);
    expect(at(tsl.bitNot(6))).toEqual([-7]);
    expect(at(tsl.shiftLeft(3, 2))).toEqual([12]);
    // Right shift keeps the sign.
    expect(at(tsl.shiftRight(-16, 2))).toEqual([-4]);
    expect(tsl.bitAnd(tsl.int(x().mul(8)), 1).type).toBe("int");
    expect(codeOf(() => tsl.bitAnd(x(), 1))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.shiftLeft(1, 0.5))).toBe("tsl-type-mismatch");
    expect(at(tsl.xor(true, false))).toEqual([1]);
    expect(at(tsl.xor(true, true))).toEqual([0]);
    expect(codeOf(() => tsl.xor(x(), true))).toBe("tsl-type-mismatch");
  });

  it("equals compares whole vectors", () => {
    expect(at(tsl.equals(tsl.vec2(1, 2), tsl.vec2(1, 2)))).toEqual([1]);
    expect(at(tsl.equals(tsl.vec2(1, 2), tsl.vec2(1, 3)))).toEqual([0]);
    expect(at(tsl.equals(tsl.floor(tsl.uv().mul(10)), tsl.vec2(3, 7)))).toEqual([1]);
    expect(at(tsl.equals(2, 2))).toEqual([1]);
    expect(codeOf(() => tsl.equals(tsl.vec2(1, 2), tsl.vec3(1, 2, 3)))).toBe("tsl-type-mismatch");
  });

  it("hash is a repeatable value in 0..1 that separates nearby seeds", () => {
    // The mixer written out again with BigInt, so the test does not share arithmetic with the implementation.
    const reference = (seed: number): number => {
      const view = new DataView(new ArrayBuffer(4));
      view.setFloat32(0, seed === 0 ? 0 : seed);
      const mask = 0xffffffffn;
      let h = (BigInt(view.getUint32(0)) + 0x9e3779b9n) & mask;
      h ^= h >> 16n; h = (h * 0x7feb352dn) & mask; h ^= h >> 15n; h = (h * 0x846ca68bn) & mask; h ^= h >> 16n;
      return Number(h >> 8n) / 16777216;
    };
    const seen = new Set<number>();
    let sum = 0;
    for (let seed = 0; seed < 2000; seed += 1) {
      const value = at(tsl.hash(seed))[0]!;
      expect(value).toBe(reference(seed));
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      seen.add(value);
      sum += value;
    }
    // No collisions among 2000 consecutive seeds, and a mean near one half.
    expect(seen.size).toBe(2000);
    expect(Math.abs(sum / 2000 - 0.5)).toBeLessThan(0.03);
    expect(at(tsl.hash(0.5))[0]).toBe(reference(0.5));
    expect(at(tsl.hash(-3.25))[0]).toBe(reference(-3.25));
    // -0 and +0 are one seed; a zero seed is not stuck at zero.
    expect(at(tsl.hash(-0))[0]).toBe(at(tsl.hash(0))[0]);
    expect(at(tsl.hash(0))[0]).toBeGreaterThan(0);
    expect(codeOf(() => tsl.hash(tsl.vec2(1, 2)))).toBe("tsl-type-mismatch");
  });

  it("noise is in 0..1, equals the lattice value at integer coordinates and is continuous between them", () => {
    const noise2 = (px: number, py: number): number => at(tsl.noise(tsl.uv()), [px, py])[0]!;
    let low = 1;
    let high = 0;
    for (let i = 0; i < 400; i += 1) {
      const value = noise2(i * 0.173 - 20, i * 0.311 - 40);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    expect(low).toBeGreaterThanOrEqual(0);
    expect(high).toBeLessThan(1);
    // It uses most of the range.
    expect(high - low).toBeGreaterThan(0.6);
    // Continuity: a step of 1e-4 changes the value by at most the largest slope (1.5 per unit per axis) times it.
    for (const [px, py] of [[0.2, 0.9], [3.999, 2.5], [4.0001, 2.5], [-1.5, -0.00005], [7.25, 7.99995]] as const) {
      expect(Math.abs(noise2(px + 1e-4, py + 1e-4) - noise2(px, py))).toBeLessThan(4e-4);
    }
    // Different lattice cells are unrelated. A value has 24 bits, so two of 900 cells can agree by chance (0.02
    // pairs expected; cells (3,26) and (23,23) do), but no cell repeats its neighbour and no row or column is a
    // shifted copy of another, which is what a weighted sum of the coordinates as the seed would produce.
    const lattice = new Set<number>();
    const grid: number[][] = [];
    for (let cx = 0; cx < 30; cx += 1) {
      grid.push([]);
      for (let cy = 0; cy < 30; cy += 1) {
        const value = noise2(cx, cy);
        grid[cx]!.push(value);
        lattice.add(value);
      }
    }
    expect(lattice.size).toBeGreaterThanOrEqual(897);
    for (let cx = 0; cx < 29; cx += 1) for (let cy = 0; cy < 29; cy += 1) {
      expect(grid[cx]![cy]).not.toBe(grid[cx + 1]![cy]);
      expect(grid[cx]![cy]).not.toBe(grid[cx]![cy + 1]);
      expect(grid[cx]![cy]).not.toBe(grid[cx + 1]![cy + 1]);
    }
    for (let row = 1; row < 30; row += 1) {
      for (const shift of [0, 1, 2, 3]) {
        let same = 0;
        for (let cx = 0; cx + shift < 30; cx += 1) if (grid[cx + shift]![row] === grid[cx]![0]) same += 1;
        expect(same, `row ${row} against row 0 shifted by ${shift}`).toBeLessThan(2);
      }
    }
    // The one and three dimensional forms: lattice points of the 1-D noise are the hash of the cell.
    expect(at(tsl.noise(tsl.float(5)))[0]).toBe(at(tsl.hash(5))[0]);
    const noise3 = at(tsl.noise(tsl.vec3(tsl.uv().mul(8), 0.5)))[0]!;
    expect(noise3).toBeGreaterThanOrEqual(0);
    expect(noise3).toBeLessThan(1);
    expect(codeOf(() => tsl.noise(tsl.vec4(1, 2, 3, 4)))).toBe("tsl-type-mismatch");
  });

  it("chains as methods on a node", () => {
    close(at(tsl.float(0.5).asin()), [Math.asin(0.5)]);
    close(at(tsl.float(2.5).round()), [2]);
    close(at(tsl.vec3(1, -1, 0).reflect(tsl.vec3(0, 1, 0))), [1, 1, 0]);
    close(at(tsl.float(8).log2()), [3]);
  });
});

describe("tsl math: lowering to GLSL and WGSL", () => {
  it("native functions use each language's own spelling", () => {
    const cases: readonly [Node, string, string][] = [
      [tsl.asin(x()), "asin(vTslUv.x)", "asin(input.vTslUv.x)"],
      [tsl.atanh(x()), "atanh(vTslUv.x)", "atanh(input.vTslUv.x)"],
      [tsl.inverseSqrt(x()), "inversesqrt(vTslUv.x)", "inverseSqrt(input.vTslUv.x)"],
      // GLSL round leaves ties to the implementation; roundEven matches WGSL round.
      [tsl.round(x()), "roundEven(vTslUv.x)", "round(input.vTslUv.x)"],
      [tsl.trunc(x()), "trunc(vTslUv.x)", "trunc(input.vTslUv.x)"],
      [tsl.atan(x(), 0.5), "atan(vTslUv.x, 0.5)", "atan2(input.vTslUv.x, 0.5)"],
      [tsl.degrees(x()), "degrees(vTslUv.x)", "degrees(input.vTslUv.x)"]
    ];
    for (const [node, glsl, wgsl] of cases) {
      const text = sources(node);
      expect(text.glsl).toContain(glsl);
      expect(text.wgsl).toContain(wgsl);
    }
    const vectors = sources(tsl.faceForward(tsl.normalWorld, tsl.positionWorld, tsl.normalWorld).add(tsl.refract(tsl.positionWorld, tsl.normalWorld, x())));
    expect(vectors.glsl).toMatch(/faceforward\(t\d+, vTslPositionWorld, t\d+\)/);
    expect(vectors.wgsl).toMatch(/faceForward\(t\d+, input\.vTslPositionWorld, t\d+\)/);
    expect(vectors.glsl).toMatch(/refract\(vTslPositionWorld, t\d+, vTslUv\.x\)/);
    expect(vectors.wgsl).toMatch(/refract\(input\.vTslPositionWorld, t\d+, input\.vTslUv\.x\)/);
  });

  it("derivatives map to dFdx / dpdx, with dFdy pointing up the screen on both back ends", () => {
    const text = sources(tsl.vec3(tsl.dFdx(x()), tsl.dFdy(x()), tsl.fwidth(x())));
    expect(text.glsl).toContain("dFdx(vTslUv.x)");
    expect(text.glsl).toContain("dFdy(vTslUv.x)");
    expect(text.glsl).toContain("fwidth(vTslUv.x)");
    expect(text.wgsl).toContain("dpdx(input.vTslUv.x)");
    // The WebGPU framebuffer's y axis points down.
    expect(text.wgsl).toContain("(-dpdy(input.vTslUv.x))");
    expect(text.wgsl).toContain("fwidth(input.vTslUv.x)");
    // A derivative has no value at one point, in the vertex stage, or inside a branch (WGSL forbids it there).
    expect(codeOf(() => tsl.evaluate(tsl.dFdx(x()), { uv: [0, 0] }))).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.compile({ positionNode: tsl.positionLocal.add(tsl.vec3(tsl.dFdx(tsl.positionLocal.x), 0, 0)) }))).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.compile({ colorNode: tsl.Fn(() => {
      const acc = tsl.vec3(0, 0, 0).toVar();
      tsl.If(x().greaterThan(0.5), () => { acc.addAssign(tsl.vec3(tsl.fwidth(x()), 0, 0)); });
      return acc;
    })() }))).toBe("invalid-tsl-graph");
    // A constant does not vary across the screen.
    close(at(tsl.dFdx(tsl.float(3))), [0]);
  });

  it("hash and noise declare one shared function per stage; bitwise operators keep WGSL's unsigned shift count", () => {
    const text = sources(tsl.vec3(tsl.hash(x()), tsl.noise(tsl.uv().mul(4)), tsl.noise(tsl.vec3(tsl.uv(), 1))));
    expect(text.glsl.match(/float tslHash\(float seed\)/g)).toHaveLength(1);
    expect(text.wgsl.match(/fn tslHash\(seed: f32\) -> f32/g)).toHaveLength(1);
    expect(text.glsl).toContain("floatBitsToUint(seed)");
    expect(text.wgsl).toContain("bitcast<u32>(seed)");
    for (const source of [text.glsl, text.wgsl]) {
      expect(source).toContain("0x9e3779b9u");
      expect(source).toContain("0x7feb352du");
      expect(source).toContain("0x846ca68bu");
    }
    const bits = sources(tsl.float(tsl.bitXor(tsl.shiftLeft(tsl.int(x()), 2), tsl.bitNot(tsl.shiftRight(tsl.int(x()), 1)))));
    expect(bits.glsl).toMatch(/\(t\d+ << 2\)/);
    expect(bits.glsl).toMatch(/\(t\d+ >> 1\)/);
    expect(bits.wgsl).toMatch(/\(t\d+ << u32\(2\)\)/);
    expect(bits.wgsl).toMatch(/\(t\d+ >> u32\(1\)\)/);
    expect(bits.wgsl).toMatch(/\(~t\d+\)/);
    expect(bits.wgsl).toMatch(/\(t\d+ \^ t\d+\)/);
  });

  it("a material using every added function bakes with both languages and compiles on the mock device", () => {
    const u = x();
    const colorNode = tsl.vec3(
      tsl.asin(u).add(tsl.acos(u)).add(tsl.atan(u)).add(tsl.sinh(u)).add(tsl.cosh(u)).add(tsl.tanh(u)).add(tsl.asinh(u)).add(tsl.acosh(u.add(1))).add(tsl.atanh(u)),
      tsl.exp2(u).add(tsl.log2(u.add(1))).add(tsl.inverseSqrt(u.add(1))).add(tsl.trunc(u)).add(tsl.round(u)).add(tsl.degrees(u)).add(tsl.radians(u)).add(tsl.cbrt(u)).add(tsl.reciprocal(u.add(1))),
      tsl.hash(u).add(tsl.noise(tsl.uv())).add(tsl.rand(tsl.uv())).add(tsl.dFdx(u)).add(tsl.dFdy(u)).add(tsl.fwidth(u)).add(tsl.float(tsl.bitAnd(tsl.int(u), 3)))
    ).add(tsl.reflect(tsl.normalWorld, tsl.normalLocal)).add(tsl.refract(tsl.normalWorld, tsl.normalLocal, 0.7)).add(tsl.faceForward(tsl.normalWorld, tsl.positionWorld, tsl.normalLocal));
    const instance = createCustomShaderMaterial(material.node({ colorNode }).custom!);
    expect(instance.sources.wgsl?.fragment).toContain("@fragment");
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    instance.dispose();
    for (const name of ["asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "exp2", "log2", "inverseSqrt", "trunc", "round",
      "degrees", "radians", "cbrt", "reciprocal", "pow2", "pow3", "pow4", "lengthSq", "difference", "reflect", "refract", "faceForward", "dFdx", "dFdy",
      "fwidth", "hash", "rand", "noise", "bitAnd", "bitOr", "bitXor", "bitNot", "shiftLeft", "shiftRight", "xor", "equals", "PI"]) {
      expect(tsl.supportedNames, name).toContain(name);
    }
  });
});
