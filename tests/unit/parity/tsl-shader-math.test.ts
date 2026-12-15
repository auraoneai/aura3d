import { describe, expect, it } from "vitest";
import { tsl, type TslNode } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";

const value = (node: TslNode) => tsl.evaluate(node, { uv: [0.25, 0.75] }).value;
const u = tsl.uv().x;
describe("R187-009 typed shader math", () => {
  it("reduces scalar masks and vector lanes including signed zeros", () => {
    for (let mask = 0; mask < 16; ++mask) {
      const lanes = [1, 2, 4, 8].map(bit => Boolean(mask & bit));
      expect(value(tsl.all(lanes))).toEqual([Number(mask === 15)]);
      expect(value(tsl.any(lanes))).toEqual([Number(mask !== 0)]);
    }
    expect(value(tsl.all(tsl.vec3(u, -0, -2)))).toEqual([0]);
    expect(value(tsl.any(tsl.vec3(u, 0, 0)))).toEqual([1]);
    expect(() => tsl.all(tsl.mat3(1))).toThrow();
  });

  it("preserves i32 bits, signed remainder, and update order", () => {
    for (const x of [-2147483648, -16777217, -1, 0, 2, 2147483647]) {
      for (const y of [-2147483648, -3, -1, 0, 3]) {
        expect(value(tsl.modInt(x, y))).toEqual([x % y || 0]);
      }
    }
    expect(value(tsl.bitcast(u))).toEqual([0x3e800000]);
    expect(value(tsl.bitcast(tsl.bitcast(u)))).toEqual([0.25]);
    expect(() => tsl.modInt(u, 2)).toThrow();
    expect(() => tsl.increment(u)).toThrow();
    const test = tsl.Fn(() => {
      const n = tsl.int(5).toVar();
      const old = tsl.incrementAfter(n);
      const newer = tsl.decrementBefore(n);
      tsl.increment(n);
      return old.mul(tsl.int(10)).add(newer);
    });
    expect(value(test())).toEqual([55]);
  });

  it("ignores translation and normalizes the transformed direction", () => {
    const matrix = tsl.mat4(0, 3, 0, 0, -2, 0, 0, 0, 0, 0, 1, 0, 12, 13, 14, 1);
    expect(value(tsl.transformDirection(matrix, tsl.vec3(u, 0, 0)))).toEqual([0, 1, 0]);
    expect(value(tsl.transformDirection(tsl.vec3(u, 0, 0), matrix))).toEqual([0, -1, 0]);
    expect(() => tsl.transformDirection(matrix, tsl.uv())).toThrow();
  });

  it("evaluates analytic curves and animated triangle noise", () => {
    expect(value(tsl.gain(tsl.uv(), 2))).toEqual([0.125, 0.875]);
    expect(value(tsl.parabola(u, 2))).toEqual([0.5625]);
    expect(value(tsl.pcurve(0.25, 1, 3))).toEqual([1]);
    expect(value(tsl.sinc(1, 4))[0]).toBeCloseTo(1, 10);
    const noise = (t: number) => value(tsl.triNoise3D(tsl.vec3(tsl.uv(), 0), 1, t))[0]!;
    expect(noise(0)).toBeGreaterThan(0);
    expect(noise(0.3)).not.toEqual(noise(0));
  });

  it.each([true, false])("emits nonconstant integer, derivative and noise nodes, lit=%s", lit => {
    const bits = tsl.bitXor(tsl.bitcast(u), 5);
    const remainder = tsl.float(tsl.modInt(bits, 7));
    const signal = tsl.select(tsl.all(tsl.uv()), tsl.noise(tsl.uv()), tsl.hash(u));
    const result = tsl.compile({
      colorNode: tsl.vec3(signal, remainder, tsl.fwidth(u)),
      ...(lit ? { roughnessNode: signal, emissiveNode: tsl.transformDirection(tsl.mat3(tsl.exp2(u)), tsl.vec3(1)) } : {})
    });
    expect(result.fragment).toContain("floatBitsToInt(");
    expect(result.wgsl?.fragment).toContain("bitcast<i32>(");
    for (const text of [result.fragment, result.wgsl!.fragment]) {
      expect(text).toContain("tslModInt(");
      expect(text).toContain("tslHash(");
      expect(text).toMatch(/dFdx|dpdx|fwidth/);
    }
  });
});

describe("R187-028 view utilities", () => {
  it("projects the ground plane below the horizon and the sky sphere above", () => {
    const project = (y: number) => value(tsl.groundedSkybox({ origin: [1, 0, 0], direction: [0, y, 1], radius: 5, height: 1 }));
    expect(project(0)[0]).toBeCloseTo(1 / 5);
    expect(project(-1)[1]).toBeCloseTo(-1 / Math.sqrt(3));
    expect(project(1)[1]).toBeCloseTo(Math.sqrt(12) / 5);
  });

  it("uses linear depth and offsets in pixels, and a normalized GGX half vector", () => {
    expect([-1, 0, 1, 2, 3].map(d => value(tsl.softParticleFade(10 + d, 10, 2))[0])).toEqual([0, 0, 0.5, 1, 1]);
    expect(() => tsl.softParticleFade(1, 2, 0)).toThrow();
    expect(value(tsl.taaJitter([1024, 512], [0.5, -0.5]))).toEqual([1 / 2048, -1 / 1024]);
    expect(value(tsl.rNoise(0))).toEqual([0.5, 0.5]);
    const axis = [0, 0, 1];
    expect(value(tsl.specularBRDF({ normal: axis, viewDirection: axis, lightDirection: axis, roughness: 1, f0: 0.5 }))[0]).toBeCloseTo(0.5 / (4 * Math.PI));
  });

  it.each([true, false])("emits dynamic view and curve expressions, lit=%s", lit => {
    const view = tsl.vec3(tsl.uv(), 1);
    const sky = tsl.groundedSkybox({ origin: [0, 1, 0], direction: view, height: 1, radius: 10 });
    const fade = tsl.softParticleFade(1, u, 1);
    const offset = tsl.taaJitter([640, 480], tsl.rNoise(u).sub(0.5));
    const specular = tsl.specularBRDF({ normal: [0, 0, 1], viewDirection: view, lightDirection: [0, 1, 1], roughness: u, f0: [0.5, 0.5, 0.5] });
    const shader = tsl.compile({
      colorNode: sky.add(tsl.vec3(offset, fade)).mul(specular),
      emissiveNode: tsl.vec3(tsl.sinc(u, 2), tsl.parabola(u, 1), tsl.pcurve(u, 2, 3)),
      ...(lit ? { roughnessNode: tsl.gain(u, 2) } : {})
    });
    for (const source of [shader.fragment, shader.wgsl!.fragment]) expect(source).toContain("normalize(");
  });

  it("keeps bounded tracing and triangle noise usable in a lit fragment", () => {
    const origin = tsl.vec3(tsl.uv(), -3);
    const t = tsl.raymarch({
      origin, direction: [0, 0, 1], maxSteps: 4, maxDistance: 8, distance: p => p.length().sub(1)
    });
    const shader = tsl.compile({ colorNode: tsl.vec3(t), roughnessNode: tsl.triNoise3D(origin, 0.25, tsl.time) });
    for (const source of [shader.fragment, shader.wgsl!.fragment]) expect(source).toContain("fract(");
  });

  it("stops after the declared distance sample budget", () => {
    const trace = (maxSteps: number) => tsl.raymarch({
      origin: [0, 0, -3], direction: [0, 0, 1], maxSteps, maxDistance: 8, distance: p => p.length().sub(1)
    });
    expect(value(trace(1))).toEqual([-1]);
    expect(value(trace(2))).toEqual([2]);
    expect(value(trace(16))).toEqual([2]);
    for (const steps of [0, 1.5, 1025]) expect(() => trace(steps)).toThrow();
    const shader = tsl.compile({ colorNode: tsl.vec3(trace(13)) });
    for (const text of [shader.fragment, shader.wgsl!.fragment]) expect(text).toMatch(/for\s*\(.*13/);
  });
});
