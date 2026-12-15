import { describe, expect, it } from "vitest";
import { tsl as display } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret";
import { compileTslMaterial } from "../../../packages/engine/src/agent-api/nodes/tsl/emit";
import { TslNode, construct } from "../../../packages/engine/src/agent-api/nodes/tsl/ir";
import { convertManagedColor, transformColorForOutput } from "../../../packages/rendering/src/ColorManagement";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

describe("linear scene attachments and output", () => {
  it("borrows only the inputs referenced by the depth edge pass and translates to WebGPU", () => {
    let expression!: TslNode;
    const pass = display.pass("depth-edge", ({ color, depth, sample, uv, texelSize }) => {
      const right = sample("depth", uv.add(construct("vec2", [texelSize.x, 0])));
      const edge = right.sub(depth).abs().min(1);
      return expression = display.renderOutput(construct("vec4", [color.rgb.mul(edge), color.w]));
    });
    expect(pass.insertAt).toBe("before-tonemap");
    expect(pass.inputs?.slice().sort()).toEqual(["color", "depth"]);
    expect(pass.fragment.glsl).toContain("texture(u_depthLinear");
    expect(pass.fragment.glsl).not.toContain("pow(");
    const translation = translatePostFragmentToWgsl(pass.fragment.glsl);
    expect(translation.textures.map(t => t.name).sort()).toEqual(["u_color", "u_depthLinear"]);
    for (const x of [0.125, 0.375, 0.625]) {
      const pixel = evaluateTsl(expression, {
        uv: [x, 0.5], screenSize: [4, 1],
        textures: (attachment, uv) => attachment === "depth" ? [uv[0]! < 0.5 ? 1 : 1.5, 0, 0, 1] : [4, 0.36, 0.006, 0.8]
      }).value;
      expect(pixel).toEqual(x === 0.375 ? [2, 0.18, 0.003, 0.8] : [0, 0, 0, 0.8]);
    }
  });

  it("samples current and previous depth as independent scalar textures", () => {
    const pass = display.pass("depth-delta", ({ depth, previousDepth }) => {
      expect(previousDepth.type).toBe("float");
      return construct("vec4", [depth, previousDepth, depth.sub(previousDepth), 1]);
    });
    expect(pass.inputs?.slice().sort()).toEqual(["depth", "previousDepth"]);
    const translation = translatePostFragmentToWgsl(pass.fragment.glsl);
    expect(translation.textures.map(t => t.name).sort()).toEqual(["u_color", "u_depthLinear", "u_previousDepth"]);
  });

  it("binds the scene normal, motion and reactive mask only when referenced", () => {
    const pass = display.pass("motion", ({ normal, velocity, reactive }) => {
      expect([normal.type, velocity.type, reactive.type]).toEqual(["vec4", "vec2", "float"]);
      return normal.mul(reactive).add(construct("vec4", [velocity, 0, 0]));
    });
    expect(pass.inputs?.slice().sort()).toEqual(["normal", "reactive", "velocity"]);
    const translation = translatePostFragmentToWgsl(pass.fragment.glsl);
    // The WebGPU translator reserves binding 2 for u_color on every pass.
    expect(translation.textures.map(t => t.name).sort()).toEqual(["u_color", "u_normal", "u_reactive", "u_velocity"]);
    expect(() => display.pass("world", () => display.positionWorld)).toThrow(/material builtin/);
  });

  it("translates a nonconstant wide-gamut scene into a linear HDR output", () => {
    const pass = display.pass("wide", ({ color }) => display.renderOutput(color, { source: "rec2020", exposure: 2 }));
    const output = translatePostFragmentToWgsl(pass.fragment.glsl);
    expect(output.wgsl).toContain("1.66049");
    expect(output.wgsl).not.toContain("pow(");
  });

  it("rejects an extra display transfer even after arithmetic or packing", () => {
    expect(() => display.pass("bad", ({ color }) => display.sRGBTransferOETF(color.rgb).mul(0.9))).toThrow(/transfer/);
    expect(() => display.pass("bad", () => construct("vec4", [display.sRGBTransferOETF([1, 0, 0]), 1]))).toThrow(/transfer/);
    expect(() => display.pass("bad", ({ depth }) => depth)).toThrow(/RGB/);
    expect(() => display.pass("bad", ({ sample }) => sample("color", 1))).toThrow(/vec2/);
  });

  it("keeps chart values linear until one display conversion", () => {
    for (const x of [-0.125, 0, 0.003, 0.18, 1, 4]) {
      const linear = evaluateTsl(display.renderOutput([x, x, x, 0.7])).value;
      expect(linear).toEqual([x, x, x, 0.7]);
      const expected = Math.sign(x) * (Math.abs(x) <= 0.0031308 ? Math.abs(x) * 12.92 : 1.055 * Math.abs(x) ** (1 / 2.4) - 0.055);
      const actual = transformColorForOutput([linear[0]!, x, x, 0.7], "linear-srgb", "srgb", { gamutMapping: "preserve" });
      expect(actual[0]).toBeCloseTo(expected, 7);
      expect(evaluateTsl(display.sRGBTransferOETF([x, x, x])).value[0]).toBeCloseTo(expected, 7);
      expect(evaluateTsl(display.sRGBTransferEOTF([expected, expected, expected])).value[0]).toBeCloseTo(x, 7);
    }
  });

  it("lowers a world-space height perturbation in both material languages", () => {
    const height = new TslNode("vec2", { k: "builtin", name: "uv" }).x;
    const program = compileTslMaterial({ colorNode: display.bumpMap(height, 0.3) });
    expect(program.fragment).toContain("dFdx(");
    expect(program.fragment).toContain("dFdy(");
    expect(program.wgsl?.fragment).toContain("dpdx(");
    expect(program.wgsl?.fragment).toContain("dpdy(");
    expect(() => display.bumpMap([1, 2])).toThrow(/scalar/);
  });

  it("converts BT.2020 primaries and D65 without clipping in either direction", () => {
    const red = convertManagedColor([1, 0, 0, 1], "linear-rec2020", "linear-srgb");
    [1.660491, -0.12455, -0.018151].forEach((v, i) => expect(red[i]).toBeCloseTo(v, 5));
    for (const color of [[1,0,0,1], [0,1,0,1], [0,0,1,1], [1,1,1,1], [-0.75,3,0.25,0.5]] as const) {
      for (const target of ["linear-srgb", "linear-display-p3", "display-p3", "extended-srgb"] as const) {
        const converted = convertManagedColor(color, "linear-rec2020", target);
        const back = convertManagedColor(converted, target, "linear-rec2020");
        color.forEach((value, index) => expect(back[index]).toBeCloseTo(value, 6));
        if (color[0] === 1 && color[1] === 1) converted.forEach(v => expect(v).toBeCloseTo(1, 6));
      }
      const graph = evaluateTsl(display.renderOutput(color, { source: "rec2020" })).value;
      convertManagedColor(color, "linear-rec2020", "linear-srgb").forEach((v, i) => expect(graph[i]).toBeCloseTo(v, 6));
    }
  });
});
