import { describe, expect, it } from "vitest";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";

describe("TSL sampling and scalar representation", () => {
  it("hoists one invariant sample before divergent flow on both backends", () => {
    const sample = tsl.texture({}, tsl.uv().mul(2));
    const colorNode = tsl.Fn(() => {
      const sum = tsl.vec4(0).toVar();
      tsl.Loop(2, () => {
        tsl.If(tsl.lessThan(tsl.uv().x, 0.5), () => sum.addAssign(sample))
          .Else(() => sum.assign(sample));
      });
      return sum;
    })();
    const result = tsl.compile({ colorNode });
    for (const [source, token] of [[result.fragment, "texture("], [result.wgsl!.fragment, "textureSample("]] as const) {
      expect(source.split(token)).toHaveLength(2);
      expect(source.indexOf(token)).toBeLessThan(source.indexOf("for ("));
    }
  });

  it("requires explicit sampling for loop-dependent coordinates and preserves the level", () => {
    const build = (explicit: boolean) => tsl.Fn(() => {
      const sum = tsl.vec4(0).toVar();
      tsl.Loop(3, ({ i }) => {
        sum.addAssign(tsl.texture({}, tsl.vec2(tsl.float(i), 0), explicit ? { level: i } : {}));
      });
      return sum;
    })();
    expect(() => tsl.compile({ colorNode: build(false) })).toThrow(/explicit level or gradients/);
    const colorNode = build(true);
    const result = tsl.compile({ colorNode });
    expect(result.fragment).toContain("textureLod(");
    expect(result.wgsl!.fragment).toContain("textureSampleLevel(");
    expect(tsl.evaluate(colorNode, {
      textures: (_, uv, options) => [uv[0]!, options!.level!, 0, 1]
    }).value).toEqual([3, 3, 0, 3]);
  });

  it("computes invariant gradients before the loop and samples varying coordinates inside it", () => {
    const uv = tsl.uv();
    const colorNode = tsl.Fn(() => {
      const sum = tsl.vec4(0).toVar();
      tsl.Loop(2, ({ i }) => {
        sum.addAssign(tsl.texture({}, uv.add(tsl.float(i)), { gradients: [tsl.dFdx(uv), tsl.dFdy(uv)] }));
      });
      return sum;
    })();
    const result = tsl.compile({ colorNode });
    for (const [source, derivative, sample] of [[result.fragment, "dFdx(", "textureGrad("], [result.wgsl!.fragment, "dpdx(", "textureSampleGrad("]] as const) {
      expect(source.indexOf(derivative)).toBeGreaterThan(-1);
      expect(source.indexOf(derivative)).toBeLessThan(source.indexOf("for ("));
      expect(source.indexOf(sample)).toBeGreaterThan(source.indexOf("for ("));
    }
  });

  it("checks gradient types, stage and sampling mode, and passes gradients through to the CPU", () => {
    const gradients = [[0.5, 0], [0, 0.25]] as const;
    const colorNode = tsl.texture({}, [0, 0], { gradients });
    const result = tsl.compile({ colorNode });
    expect(result.fragment).toContain("textureGrad(");
    expect(result.wgsl!.fragment).toContain("textureSampleGrad(");
    expect(tsl.evaluate(colorNode, { textures: (_, __, options) => options!.gradients!.flat() }).value).toEqual([0.5, 0, 0, 0.25]);
    expect(() => tsl.compile({ positionNode: colorNode.rgb })).toThrow(/fragment stage/);
    expect(() => tsl.texture({}, undefined, { level: 0, gradients })).toThrow(/either/);
    expect(() => tsl.texture({}, undefined, { gradients: [1, 2] })).toThrow(/two vec2/);
  });

  it("emits matching flat interpolation and bitcasts on both backends", () => {
    const bits = tsl.floatBitsToInt(tsl.varying(tsl.positionLocal.x, "flat"));
    const result = tsl.compile({ colorNode: tsl.vec3(tsl.intBitsToFloat(bits)) });
    expect(result.vertex).toContain("flat out float");
    expect(result.fragment).toContain("flat in float");
    expect(result.fragment).toContain("floatBitsToInt(");
    expect(result.fragment).toContain("intBitsToFloat(");
    expect(result.wgsl!.vertex).toContain("@interpolate(flat)");
    expect(result.wgsl!.fragment).toContain("@interpolate(flat)");
    expect(result.wgsl!.fragment).toContain("bitcast<i32>(");
    expect(result.wgsl!.fragment).toContain("bitcast<f32>(");
    for (const [value, expected] of [[-0, -2147483648], [1, 1065353216], [-2, -1073741824]] as const) {
      expect(tsl.evaluate(tsl.floatBitsToInt(value)).value).toEqual([expected]);
      expect(tsl.evaluate(tsl.intBitsToFloat(tsl.int(expected))).value).toEqual([value]);
    }
    expect(() => tsl.intBitsToFloat(1)).toThrow(/requires int/);
  });
});
