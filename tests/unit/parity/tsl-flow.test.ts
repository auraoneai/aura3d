import { describe, expect, it } from "vitest";
import { tsl, type TslNode } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";

describe("TSL lexical flow", () => {
  it("shadows properties, invalidates inherited expressions and shares a single varying", () => {
    const root = tsl.context(), left = root.child(), right = root.child();
    root.property("tint", 0.25);
    const shade = (c: typeof root) => c.share("shade", () => c.property("tint").mul(2));
    const old = shade(right);
    left.property("tint", 0.75);
    expect(shade(right)).toBe(old);
    root.property("tint", 0.125);
    const uv = () => root.share("coords", () => tsl.varying(tsl.positionLocal.xy, "flat"));
    const colorNode = tsl.vec3(shade(left), shade(right), uv().x.add(uv().y));
    expect(tsl.evaluate(colorNode, { positionLocal: [1, 2, 3] }).value).toEqual([1.5, 0.25, 3]);
    const compiled = tsl.compile({ colorNode });
    expect(compiled.vertex.match(/flat out vec2/g)).toHaveLength(1);
    expect(compiled.wgsl!.fragment.match(/@interpolate\(flat\)/g)).toHaveLength(1);
    root.invalidate();
    expect(shade(right)).not.toBe(old);
    expect(() => left.property("tint", false)).toThrow(/type/);
  });

  it("steps an explicitly driven clock and evaluates nested typed functions", () => {
    const clock = tsl.frameContext();
    const sum = tsl.defineFunction({ count: "int", delta: "float" }, "float", ({ count, delta }) => {
      const total = tsl.float(0).toVar();
      tsl.Loop(count, () => tsl.Loop(2, () => total.addAssign(delta)));
      return total;
    });
    const result = sum(tsl.struct({ count: clock.frameId, delta: clock.deltaTime }));
    const colorNode = tsl.vec3(result, clock.time, clock.frameId);
    for (const delta of [0.25, 0.5, 0.125]) clock.step(delta);
    expect(tsl.evaluate(colorNode, { uniforms: clock.uniforms }).value).toEqual([0.75, 0.875, 3]);
    const compiled = tsl.compile({ colorNode });
    for (const src of [compiled.fragment, compiled.wgsl!.fragment]) expect(src.match(/for \(/g)).toHaveLength(2);
    expect(() => sum({ count: 1, delta: 0 })).toThrow(/parameter/);
    expect(() => clock.step(-1)).toThrow(/delta/);
    const active = tsl.compile({ colorNode: tsl.vec3(clock.frameId) }).uniforms;
    const writes = new Map<string, number>();
    clock.step(0.25, (name, value) => writes.set(name, value), active);
    expect([...writes]).toEqual([["tslFrameId", 4]]);
  });

  it("does not reuse an expression after its local variable changes", () => {
    const colorNode = tsl.Fn(() => {
      const x = tsl.float(1).toVar();
      const double = x.mul(2);
      const saved = double.toVar();
      x.assign(3);
      return tsl.vec3(saved, double, x);
    })();
    expect(tsl.evaluate(colorNode).value).toEqual([2, 6, 3]);
    const compiled = tsl.compile({ colorNode });
    for (const src of [compiled.fragment, compiled.wgsl!.fragment]) expect(src.match(/tslv0 \* 2.0/g)).toHaveLength(2);
  });

  it("rejects escaping branch locals and loop counters", () => {
    for (const loop of [false, true]) {
      const colorNode = tsl.Fn(() => {
        let escaped!: TslNode;
        if (loop) tsl.Loop(1, ({ i }) => { escaped = i; });
        else tsl.If(true, () => { escaped = tsl.float(1).toVar(); });
        return tsl.vec3(escaped);
      })();
      expect(() => tsl.compile({ colorNode })).toThrow(/outside/);
      expect(() => tsl.evaluate(colorNode)).toThrow(/declaration/);
    }
  });

  it("hoists derivatives inside a loop-scaled explicit gradient", () => {
    const uv = tsl.uv();
    const colorNode = tsl.Fn(() => {
      const sum = tsl.vec4(0).toVar();
      tsl.Loop(3, ({ i }) => {
        const scale = tsl.float(i).add(1);
        sum.addAssign(tsl.texture({}, uv.mul(scale), { gradients: [tsl.dFdx(uv).mul(scale), tsl.dFdy(uv).mul(scale)] }));
      });
      return sum;
    })();
    const compiled = tsl.compile({ colorNode });
    for (const src of [compiled.fragment, compiled.wgsl!.fragment]) {
      const [before, after] = src.split("for (");
      expect(before).toMatch(/d[Fp]dx\(/);
      expect(before).toMatch(/d[Fp]dy\(/);
      expect(after).toMatch(/texture(Sample)?Grad\(/);
    }
  });

  it("multiplies rectangular matrices column first, with checked dimensions", () => {
    for (const [make, w, h] of [
      [tsl.mat2x3, 2, 3], [tsl.mat2x4, 2, 4], [tsl.mat3x2, 3, 2],
      [tsl.mat3x4, 3, 4], [tsl.mat4x2, 4, 2], [tsl.mat4x3, 4, 3]
    ] as const) {
      const matrix = make(...Array.from({ length: w }, (_, i) => Array(h).fill(i + 1)));
      expect([matrix.width, matrix.height]).toEqual([w, h]);
      const v = matrix.mul(tsl.uniform(Array(w).fill(1)));
      expect(tsl.evaluate(v).value).toEqual(Array(h).fill(w * (w + 1) / 2));
      expect(tsl.compile({ colorNode: tsl.vec3(v.xy, 0) }).wgsl!.fragment).toContain(" * ");
      expect(() => matrix.mul(1)).toThrow(/matrix operand/);
    }
  });

  it("blends triplanar seams without multiplying sampler bindings", () => {
    const colorNode = tsl.triplanarTexture({}, 2);
    const result = tsl.compile({ colorNode });
    expect(result.uniforms).toHaveLength(1);
    expect(result.wgsl!.fragment.match(/textureSample\(/g)).toHaveLength(3);
    for (const y of [0.999, 1, 1.001]) {
      const sample = tsl.evaluate(colorNode, {
        positionWorld: [0.25, 0.125, 0.375], normalWorld: [1, y, 0],
        textures: (_, uv) => [uv[0]!, uv[1]!, 0, 1]
      });
      expect(Math.abs(sample.value[0]! - 0.5)).toBeLessThan(2 / 255);
    }
  });
});
