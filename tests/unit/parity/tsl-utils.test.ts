import { describe, expect, it } from "vitest";
import { material, texture, tsl } from "../../../packages/engine/src/agent-api/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { AuraRuntimeError } from "../../../packages/engine/src/agent-api/compiler/errors.js";
import { MockRenderDevice } from "../../../packages/rendering/src";
import { applyToneOperator, cineonToneMapping } from "../../../packages/rendering/src/post/ToneOperators.js";

// three.js r187 parity, step 12: the utility and display functions added to the `tsl` namespace. Values are checked on
// the CPU reference (`tsl.evaluate`) against independent arithmetic; the tone operators against the renderer's own CPU
// operators, which are a separate implementation. That GLSL and WGSL draw the CPU value on both back ends is checked
// by tests/browser/parity-tsl-webgpu.spec.ts.

type Node = ReturnType<typeof tsl.float>;
const at = (node: Node, uv: readonly [number, number] = [0.3, 0.7]): number[] => [...tsl.evaluate(node, { uv, time: 0.25 }).value];
const close = (actual: readonly number[], expected: readonly number[], digits = 6): void => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((value, index) => expect(value, `component ${index}`).toBeCloseTo(expected[index]!, digits));
};
const codeOf = (fn: () => unknown): string | undefined => {
  try { fn(); } catch (error) { return error instanceof AuraRuntimeError ? error.code : `non-aura:${String(error)}`; }
  return undefined;
};
/** A colour that is not a constant, so nothing is folded away before evaluation. */
const live = (r: number, g: number, b: number): Node => tsl.vec3(tsl.uv().x.mul(0).add(r), g, b);

describe("tsl utilities: values", () => {
  it("remap, rotate and posterize", () => {
    close(at(tsl.remap(0.5, 0.25, 0.75)), [0.5]);
    close(at(tsl.remap(1, 0, 2, 10, 20)), [15]);
    // remap does not clamp; remapClamp does.
    close(at(tsl.remap(2, 0, 1, 0.2, 0.8)), [1.4]);
    close(at(tsl.remapClamp(2, 0, 1, 0.2, 0.8)), [0.8]);
    close(at(tsl.remapClamp(-1, 0, 1, 0.2, 0.8)), [0.2]);
    // Anticlockwise: +x turns to +y after a quarter turn.
    close(at(tsl.rotate(tsl.vec2(1, 0), Math.PI / 2)), [0, 1]);
    close(at(tsl.rotate(tsl.vec2(0, 1), Math.PI / 2)), [-1, 0]);
    // About the centre (0.5, 0.5): half a turn maps (1, 0.5) to (0, 0.5).
    close(at(tsl.rotateUV(tsl.vec2(1, 0.5), Math.PI)), [0, 0.5]);
    close(at(tsl.rotateUV(tsl.vec2(1, 0), Math.PI / 2, [0, 0])), [0, 1]);
    close(at(tsl.posterize(0.63, 4)), [0.5]);
    close(at(tsl.posterize(tsl.vec3(0.1, 0.5, 0.99), 4)), [0, 0.5, 0.75]);
    expect(codeOf(() => tsl.rotate(tsl.vec3(1, 0, 0), 1))).toBe("tsl-type-mismatch");
  });

  it("oscillators have a period of one and default to time", () => {
    close(at(tsl.oscSine(0)), [0.5]);
    close(at(tsl.oscSine(0.25)), [1]);
    close(at(tsl.oscSine(0.75)), [0]);
    close(at(tsl.oscSine(1.25)), [1]);
    close(at(tsl.oscSquare(0.25)), [0]);
    close(at(tsl.oscSquare(0.75)), [1]);
    close(at(tsl.oscTriangle(0)), [0]);
    close(at(tsl.oscTriangle(0.25)), [0.5]);
    close(at(tsl.oscTriangle(0.5)), [1]);
    close(at(tsl.oscTriangle(0.75)), [0.5]);
    close(at(tsl.oscSawtooth(1.25)), [0.25]);
    // The context's time is 0.25.
    close(at(tsl.oscSine()), [1]);
    close(at(tsl.oscSawtooth()), [0.25]);
  });

  it("checker, sprite sheet frames, arrays and Switch", () => {
    close(at(tsl.checker(tsl.vec2(0.25, 0.25))), [0]);
    close(at(tsl.checker(tsl.vec2(0.75, 0.25))), [1]);
    close(at(tsl.checker(tsl.vec2(0.75, 0.75))), [0]);
    close(at(tsl.checker(), [0.75, 0.25]), [1]);
    // A 4 x 2 sheet: frame 0 is the top-left cell, frame 5 the second cell of the bottom row.
    close(at(tsl.spritesheetUV([4, 2], tsl.vec2(0.5, 0.5), 0)), [0.125, 0.75]);
    close(at(tsl.spritesheetUV([4, 2], tsl.vec2(0.5, 0.5), 5)), [0.375, 0.25]);
    // The frame number wraps, and a fractional frame is floored.
    close(at(tsl.spritesheetUV([4, 2], tsl.vec2(0.5, 0.5), 13.7)), [0.375, 0.25]);
    const palette = tsl.array([tsl.vec3(1, 0, 0), tsl.vec3(0, 1, 0), tsl.vec3(0, 0, 1)]);
    expect(palette.length).toBe(3);
    close(at(palette.element(2)), [0, 0, 1]);
    close(at(palette.element(tsl.int(tsl.uv().x.mul(4)))), [0, 1, 0]);
    expect(codeOf(() => tsl.array([tsl.vec3(1, 0, 0), tsl.vec2(1, 0)]))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.array([]))).toBe("invalid-tsl-graph");
    const banded = (u: number): number[] => at(tsl.Fn(() => {
      const value = tsl.float(0).toVar();
      tsl.Switch(tsl.int(tsl.uv().x.mul(10)))
        .Case(1, 2, () => { value.assign(0.2); })
        .Case(3, () => { value.assign(0.3); })
        .Default(() => { value.assign(0.9); });
      return value;
    })(), [u, 0]);
    close(banded(0.15), [0.2]);
    close(banded(0.25), [0.2]);
    close(banded(0.35), [0.3]);
    close(banded(0.55), [0.9]);
    // Without a Default no branch runs.
    close(at(tsl.Fn(() => { const value = tsl.float(0.5).toVar(); tsl.Switch(tsl.int(7)).Case(1, () => { value.assign(1); }); return value; })()), [0.5]);
    expect(codeOf(() => tsl.Switch(tsl.int(1)))).toBeUndefined();
    expect(codeOf(() => tsl.Switch(tsl.int(1)).Case(1, () => undefined))).toBe("tsl-statement-outside-fn");
    expect(codeOf(() => tsl.Fn(() => { tsl.Switch(tsl.int(1)).Default(() => undefined); return tsl.float(0); })())).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.Switch(tsl.vec2(1, 2)))).toBe("tsl-type-mismatch");
  });

  it("luminance, saturation, vibrance and hue", () => {
    close(at(tsl.luminance(live(1, 1, 1))), [1]);
    close(at(tsl.luminance(live(1, 0, 0))), [0.2126]);
    close(at(tsl.luminance(live(0.2, 0.4, 0.6))), [0.2126 * 0.2 + 0.7152 * 0.4 + 0.0722 * 0.6]);
    close(at(tsl.luminance(live(0.2, 0.4, 0.6), tsl.vec3(0, 0, 1))), [0.6]);
    close(at(tsl.grayscale(live(1, 0, 0))), [0.2126, 0.2126, 0.2126]);
    close(at(tsl.saturation(live(1, 0, 0), 0)), [0.2126, 0.2126, 0.2126]);
    close(at(tsl.saturation(live(1, 0, 0), 1)), [1, 0, 0]);
    // Past 1 it moves away from grey: 0.2126 + 2 * (c - 0.2126).
    close(at(tsl.saturation(live(1, 0, 0), 2)), [1.7874, -0.2126, -0.2126]);
    // mean 0.4, largest 0.6: weight = (0.6 - 0.4) * 0.5 * -3 = -0.3, so each channel moves 0.3 of its gap away from 0.6.
    close(at(tsl.vibrance(live(0.6, 0.4, 0.2), 0.5)), [0.6, 0.34, 0.08]);
    // A grey has no gap between largest and mean: unchanged.
    close(at(tsl.vibrance(live(0.5, 0.5, 0.5), 1)), [0.5, 0.5, 0.5]);
    // A third of a turn about the grey axis cycles the channels: red to green to blue.
    close(at(tsl.hue(live(1, 0, 0), (2 * Math.PI) / 3)), [0, 1, 0]);
    close(at(tsl.hue(live(0, 1, 0), (2 * Math.PI) / 3)), [0, 0, 1]);
    close(at(tsl.hue(live(1, 0.2, 0.1), 0)), [1, 0.2, 0.1]);
    close(at(tsl.hue(live(1, 0.2, 0.1), 2 * Math.PI)), [1, 0.2, 0.1]);
    // Grey is on the axis, and the sum of the channels is kept for any angle.
    close(at(tsl.hue(live(0.4, 0.4, 0.4), 1.234)), [0.4, 0.4, 0.4]);
    const turned = at(tsl.hue(live(0.9, 0.3, 0.1), 0.7));
    expect(turned[0]! + turned[1]! + turned[2]!).toBeCloseTo(1.3, 6);
    expect(codeOf(() => tsl.luminance(tsl.vec4(1, 1, 1, 1)))).toBe("tsl-type-mismatch");
  });

  it("the sRGB transfer functions are inverses and switch segment at the standard thresholds", () => {
    const encode = (x: number): number => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    const decode = (x: number): number => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    for (const x of [0, 0.001, 0.003, 0.0032, 0.05, 0.18, 0.5, 1]) {
      close(at(tsl.sRGBTransferOETF(live(x, x, x))), [encode(x), encode(x), encode(x)]);
      close(at(tsl.sRGBTransferEOTF(live(x, x, x))), [decode(x), decode(x), decode(x)]);
      close(at(tsl.sRGBTransferEOTF(tsl.sRGBTransferOETF(live(x, x, x)))), [x, x, x]);
    }
    // Mid grey: linear 0.5 encodes to 0.7354; encoded 0.5 decodes to 0.2140.
    expect(at(tsl.sRGBTransferOETF(live(0.5, 0.5, 0.5)))[0]).toBeCloseTo(0.735357, 5);
    expect(at(tsl.sRGBTransferEOTF(live(0.5, 0.5, 0.5)))[0]).toBeCloseTo(0.214041, 5);
  });

  it("alpha premultiplication and the blend modes", () => {
    const rgba = (r: number, g: number, b: number, a: number): Node => tsl.vec4(live(r, g, b), a);
    close(at(tsl.premultiplyAlpha(rgba(1, 0.5, 0, 0.5))), [0.5, 0.25, 0, 0.5]);
    close(at(tsl.unpremultiplyAlpha(rgba(0.5, 0.25, 0, 0.5))), [1, 0.5, 0, 0.5]);
    // Zero alpha has no colour to recover: black, not a division by zero.
    close(at(tsl.unpremultiplyAlpha(rgba(0.5, 0.25, 0, 0))), [0, 0, 0, 0]);
    // burn: 1 - (1 - base) / blend, held at 0; dodge: base / (1 - blend), held at 1.
    close(at(tsl.blendBurn(live(0.5, 1, 0.2), live(0.5, 0.25, 0))), [0, 1, 0]);
    close(at(tsl.blendBurn(live(0.8, 0.8, 0.8), live(0.5, 0.5, 0.5))), [0.6, 0.6, 0.6]);
    close(at(tsl.blendDodge(live(0.25, 0, 0.5), live(0.5, 1, 1))), [0.5, 0, 1]);
    // screen: 1 - (1 - base)(1 - blend).
    close(at(tsl.blendScreen(live(0.5, 0, 1), live(0.5, 0.25, 0))), [0.75, 0.25, 1]);
    // overlay: 2 base blend below 0.5, 1 - 2 (1 - base)(1 - blend) from 0.5 up.
    close(at(tsl.blendOverlay(live(0.25, 0.75, 0.5), live(0.5, 0.5, 0.2))), [0.25, 0.75, 0.2]);
    // source-over with straight alpha.
    close(at(tsl.blendColor(rgba(0, 0, 1, 1), rgba(1, 0, 0, 0.25))), [0.25, 0, 0.75, 1]);
    close(at(tsl.blendColor(rgba(0, 0, 1, 0.5), rgba(1, 0, 0, 0.5))), [2 / 3, 0, 1 / 3, 0.75]);
    close(at(tsl.blendColor(rgba(0, 0, 1, 0), rgba(1, 0, 0, 0))), [0, 0, 0, 0]);
    expect(codeOf(() => tsl.blendColor(tsl.vec3(0, 0, 1), tsl.vec4(1, 0, 0, 1)))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.premultiplyAlpha(tsl.vec3(1, 0, 0)))).toBe("tsl-type-mismatch");
  });

  it("tone mapping matches the renderer's CPU operators", () => {
    const colours: readonly (readonly [number, number, number])[] = [
      [0, 0, 0], [0.02, 0.05, 0.01], [0.18, 0.18, 0.18], [0.5, 0.2, 0.9], [1, 1, 1], [2.5, 0.7, 0.1], [8, 8, 8], [0.9, 0.05, 0.6]
    ];
    for (const operator of ["linear", "reinhard", "aces", "agx", "neutral"] as const) {
      for (const colour of colours) {
        for (const exposure of [0.5, 1, 2]) {
          const expected = applyToneOperator(operator, colour, exposure);
          close(at(tsl.toneMapping(operator, live(...colour), exposure)), [...expected], 5);
        }
      }
    }
    for (const colour of colours) close(at(tsl.cineonToneMapping(live(...colour), 1.5)), [...cineonToneMapping(colour, 1.5)], 5);
    // The named functions are the operators `toneMapping` selects.
    close(at(tsl.acesFilmicToneMapping(live(0.5, 0.2, 0.9), 1.2)), at(tsl.toneMapping("aces", live(0.5, 0.2, 0.9), 1.2)));
    close(at(tsl.agxToneMapping(live(0.5, 0.2, 0.9))), at(tsl.toneMapping("agx", live(0.5, 0.2, 0.9))));
    close(at(tsl.neutralToneMapping(live(0.5, 0.2, 0.9))), at(tsl.toneMapping("neutral", live(0.5, 0.2, 0.9))));
    close(at(tsl.reinhardToneMapping(live(1, 3, 0))), [0.5, 0.75, 0]);
    close(at(tsl.linearToneMapping(live(0.4, 2, -1), 2)), [0.8, 1, 0]);
    // "none" only applies exposure.
    close(at(tsl.toneMapping("none", live(0.4, 2, 3), 2)), [0.8, 4, 6]);
    expect(codeOf(() => tsl.toneMapping("filmic" as never, live(1, 1, 1)))).toBe("invalid-tsl-graph");
  });
});

describe("tsl utilities: lowering to GLSL and WGSL", () => {
  it("the tangent frame is built from derivatives, so it is fragment-only and has no value at one point", () => {
    const result = tsl.compile({ colorNode: tsl.tangentWorld().add(tsl.bitangentWorld()) });
    expect(result.fragment).toContain("dFdx(vTslPositionWorld)");
    expect(result.fragment).toContain("dFdy(vTslUv)");
    expect(result.wgsl!.fragment).toContain("dpdx(input.vTslPositionWorld)");
    expect(result.wgsl!.fragment).toContain("(-dpdy(input.vTslUv))");
    // The shared parts of the frame are computed once for the tangent and the bitangent.
    expect(result.fragment.match(/dFdx\(vTslPositionWorld\)/g)).toHaveLength(1);
    expect(result.wgsl!.fragment.match(/dpdx\(input\.vTslPositionWorld\)/g)).toHaveLength(1);
    expect(codeOf(() => tsl.evaluate(tsl.tangentWorld(), { positionWorld: [0, 0, 0], normalWorld: [0, 0, 1], uv: [0, 0] }))).toBe("invalid-tsl-graph");
    expect(codeOf(() => tsl.compile({ positionNode: tsl.positionLocal.add(tsl.tangentWorld()) }))).toBe("invalid-tsl-graph");
  });

  it("normalMap decodes a texture sample, scales its x and y, and accepts a vec2 scale", () => {
    const handle = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]), colorSpace: "linear" });
    const options = { colorNode: tsl.normalMap(tsl.texture(handle, tsl.uv(), { name: "uNormalMap" }), tsl.uniform(0.5, { name: "uBump" })) };
    const result = tsl.compile(options);
    expect(result.uniforms.map((uniform) => uniform.name).sort()).toEqual(["uBump", "uNormalMap"]);
    expect(result.fragment).toContain("texture(uNormalMap, vTslUv)");
    expect(result.wgsl!.fragment).toContain("textureSample(u_uNormalMapTexture, u_uNormalMapSampler, input.vTslUv)");
    expect(result.wgsl!.fragment).toMatch(/\(t\d+\.xy \* aura\.u_uBump\)/);
    const instance = createCustomShaderMaterial(material.node(options).custom!);
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    instance.dispose();
    expect(tsl.normalMap(tsl.vec3(0.5, 0.5, 1), tsl.vec2(1, -1)).type).toBe("vec3");
    expect(codeOf(() => tsl.normalMap(tsl.vec2(0.5, 0.5)))).toBe("tsl-type-mismatch");
    expect(codeOf(() => tsl.normalMap(tsl.vec3(0.5, 0.5, 1), tsl.vec3(1, 1, 1)))).toBe("tsl-type-mismatch");
  });

  it("Switch lowers to an if / else-if chain in both languages", () => {
    const result = tsl.compile({ colorNode: tsl.Fn(() => {
      const colour = tsl.vec3(0, 0, 0).toVar();
      tsl.Switch(tsl.int(tsl.uv().x.mul(3)))
        .Case(0, () => { colour.assign(tsl.vec3(1, 0, 0)); })
        .Case(1, 2, () => { colour.assign(tsl.vec3(0, 1, 0)); })
        .Default(() => { colour.assign(tsl.vec3(0, 0, 1)); });
      return colour;
    })() });
    for (const source of [result.fragment, result.wgsl!.fragment]) {
      expect(source).toMatch(/if \(t\d+\) \{/);
      expect(source).toMatch(/\} else if \(t\d+\) \{/);
      expect(source).toContain("} else {");
      // An int subject is compared with int literals, and two values of one case are joined with or.
      expect(source).toMatch(/\(t\d+ == 0\)/);
      expect(source).toMatch(/\(t\d+ \|\| t\d+\)/);
    }
  });

  it("a material using every added utility bakes with both languages and compiles on the mock device", () => {
    const base = tsl.vec3(tsl.uv(), 0.5);
    const colorNode = tsl.vec3(tsl.remap(tsl.uv().x, 0.2, 0.8), tsl.remapClamp(tsl.uv().y, 0.2, 0.8), tsl.posterize(tsl.uv().x, 4))
      .add(tsl.vec3(tsl.rotate(tsl.uv(), 0.5), 0)).add(tsl.vec3(tsl.rotateUV(tsl.uv(), tsl.time), 0))
      .add(tsl.vec3(tsl.oscSine(), tsl.oscSquare(), tsl.oscTriangle())).add(tsl.vec3(tsl.oscSawtooth(), tsl.checker(), 0))
      .add(tsl.vec3(tsl.matcapUV(), 0)).add(tsl.vec3(tsl.spritesheetUV([4, 4], tsl.uv(), tsl.time.mul(8)), 0))
      .add(tsl.array([base, base.mul(2)]).element(tsl.int(tsl.uv().x.mul(2))))
      .add(tsl.grayscale(base)).add(tsl.saturation(base, 0.5)).add(tsl.vibrance(base, 0.5)).add(tsl.hue(base, 1)).add(tsl.vec3(tsl.luminance(base)))
      .add(tsl.sRGBTransferOETF(base)).add(tsl.sRGBTransferEOTF(base))
      .add(tsl.unpremultiplyAlpha(tsl.premultiplyAlpha(tsl.vec4(base, 0.5))).rgb)
      .add(tsl.toneMapping("linear", base)).add(tsl.reinhardToneMapping(base)).add(tsl.cineonToneMapping(base))
      .add(tsl.acesFilmicToneMapping(base)).add(tsl.agxToneMapping(base)).add(tsl.neutralToneMapping(base))
      .add(tsl.blendBurn(base, base)).add(tsl.blendDodge(base, base)).add(tsl.blendScreen(base, base)).add(tsl.blendOverlay(base, base))
      .add(tsl.blendColor(tsl.vec4(base, 1), tsl.vec4(base, 0.5)).rgb)
      .add(tsl.tangentWorld()).add(tsl.bitangentWorld()).add(tsl.normalMap(base));
    const instance = createCustomShaderMaterial(material.node({ colorNode }).custom!);
    expect(instance.sources.wgsl?.fragment).toContain("@fragment");
    expect(instance.compile(new MockRenderDevice()).ok).toBe(true);
    instance.dispose();
    for (const name of ["remap", "remapClamp", "rotate", "rotateUV", "oscSine", "oscSquare", "oscTriangle", "oscSawtooth", "checker", "matcapUV", "spritesheetUV",
      "posterize", "array", "Switch", "luminance", "grayscale", "saturation", "vibrance", "hue", "sRGBTransferOETF", "sRGBTransferEOTF", "premultiplyAlpha",
      "unpremultiplyAlpha", "toneMapping", "linearToneMapping", "reinhardToneMapping", "cineonToneMapping", "acesFilmicToneMapping", "agxToneMapping",
      "neutralToneMapping", "blendBurn", "blendDodge", "blendScreen", "blendOverlay", "blendColor", "tangentWorld", "bitangentWorld", "normalMap"]) {
      expect(tsl.supportedNames, name).toContain(name);
      expect((tsl as unknown as Record<string, unknown>)[name], name).toBeDefined();
    }
  });
});
