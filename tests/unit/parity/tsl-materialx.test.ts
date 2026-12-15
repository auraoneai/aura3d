import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";
import { tslMaterialX as mx } from "../../../packages/engine/src/agent-api/nodes/tsl/materialX.js";
import { construct, toNode, Fn, Loop, type TslNode } from "../../../packages/engine/src/agent-api/nodes/tsl/ir.js";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret.js";
import { compileTslMaterial } from "../../../packages/engine/src/agent-api/nodes/tsl/emit.js";

const p = [-1.25, 0.375], q = [...p, 2.5];
function sample(node: TslNode, ...expected: number[]) {
  const { value } = evaluateTsl(node, { uv: p, time: 23 });
  expect(value.length).toBe(expected.length);
  value.forEach((actual, i) => expect(actual).toBeCloseTo(expected[i]!, 5));
}

describe("R187-008 portable MaterialX graphs", () => {
  it("implements every inventoried factory", () => {
    const families = JSON.parse(readFileSync("tools/bench-vs-threejs/visual/tsl-families.json", "utf8"));
    expect(Object.keys(mx).sort()).toEqual(families["R187-008"].sort());
    for (const name of Object.keys(mx) as (keyof typeof mx)[]) {
      expect(tsl.supportedNames).toContain(name);
      expect(tsl[name]).toBe(mx[name]);
    }
  });

  it("supports vector broadcasts, signed powers, comparison ties and degenerate ranges", () => {
    sample(mx.mx_add([1, 2], 3), 4, 5);
    sample(mx.mx_subtract([1, 2], 3), -2, -1);
    sample(mx.mx_divide(mx.mx_multiply([2, 4], 3), 2), 3, 6);
    sample(mx.mx_modulo(-1.25, 1), 0.75);
    sample(mx.mx_safepower(-4, 0.5), -2);
    sample(mx.mx_power(3, 2), 9);
    sample(mx.mx_atan2(1, 0), Math.PI / 2);
    sample(mx.mx_smoothstep([0.25, 0.75]), 0.15625, 0.84375);
    sample(mx.mx_smoothstep([0.25, 0.75], 1, 0.5), 0, 1);
    sample(mx.mx_contrast(mx.mx_invert(0.25), 2), 1);
    sample(mx.mx_ifgreater(2, 2, 4, 8), 8);
    sample(mx.mx_ifgreatereq(2, 2, 4, 8), 4);
    sample(mx.mx_ifequal(2, 2, [4, 3], [8, 9]), 4, 3);
    sample(mx.mx_timer(), 23);
    const frame = mx.mx_frame();
    expect(evaluateTsl(frame, { uniforms: new Map([[frame, 17]]) }).value).toEqual([17]);
  });

  it("converts hue turns, gray, and both branches of the sRGB transfer", () => {
    sample(mx.mx_hsvtorgb([-1 / 6, 1, 0.5]), 0.5, 0, 0.5);
    sample(mx.mx_rgbtohsv([0.75, 0.25, 0.5]), 11 / 12, 2 / 3, 0.75);
    sample(mx.mx_rgbtohsv([0, 0, 0]), 0, 0, 0);
    sample(mx.mx_srgb_texture_to_lin_rec709([0.04045, 0.5, 1]), 0.003130805, 0.21404114, 1);
    sample(mx.mx_separate([4, 3, 2, 1], "outG"), 3);
    expect(() => mx.mx_separate([1, 2], "b")).toThrow();
  });

  it("preserves corner order, clamped ramps, inverse placement, and flat normals", () => {
    sample(mx.mx_ramplr(3, 5), 3);
    sample(mx.mx_ramptb(0, 8), 3);
    sample(mx.mx_ramp4(2, 4, 0, 2, [0.25, 0.75]), 2);
    sample(mx.mx_transform_uv(2, 1), -1.5, 1.75);
    sample(mx.mx_rotate2d([1, 0], 90), 0, -1);
    sample(mx.mx_rotate3d([1, 0, 0], 90), 0, 0, 1);
    sample(mx.mx_place2d([2, 4], 0, [2, 4], 90, [0, 1]), 1, -2);
    sample(mx.mx_place2d([2, 4], 0, [2, 4], 90, [0, 1], 1), 1.5, -0.5);
    sample(mx.mx_heighttonormal(1, 1, [0, 0]), 0.5, 0.5, 1);
    sample(mx.mx_splittb(2, 3, 0.5, [0, 0.7]), 3);
    sample(mx.mx_splitlr(2, 3, 0.5, [0, 0.7]), 2);
    sample(mx.mx_aastep(0.5, 0.5), 1);
  });

  // Independent integer lookup3 and direct, weighted corner sums at (-1.25, .375[, 2.5]).
  it("matches cell and gradient references for dynamic and folded negative cells", () => {
    sample(mx.mx_cell_noise_float(), 0.041623513);
    sample(mx.mx_cell_noise_vec3(), 0.09049584, 0.71762664, 0.65081449);
    sample(mx.mx_cell_noise_vec3(q), 0.50946154, 0.55963465, 0.92283031);
    sample(mx.mx_noise_float(p), 0.31507162);
    sample(mx.mx_noise_vec3(q), -0.31171116, -0.10473986, 0.34666167);
    sample(mx.mx_noise_vec4(), 0.31507162, 0.15175761, 0.13949615, -0.40386936);
    sample(mx.mx_noise_vec4(q), -0.31171116, -0.10473986, 0.34666167, 0.07675348);
    for (const x of [-1.000001, -1, -0.999999]) sample(mx.mx_noise_float([x, 0]), 0);
    sample(mx.mx_cell_noise_float([-1.000001, 0]), 0.041623513);
    expect(evaluateTsl(mx.mx_cell_noise_float([-1, 0])).value[0]).not.toBeCloseTo(0.041623513);
  });

  it("matches three octave sums and unified dispatch", () => {
    sample(mx.mx_fractal_noise_float_2d(), -0.04569098);
    sample(mx.mx_fractal_noise_float(q), -0.27574924);
    sample(mx.mx_fractal_noise_vec2(q), -0.27574924, -0.44195784);
    sample(mx.mx_fractal_noise_vec3(q), -0.27574924, -0.25709850, 0.25352031);
    sample(mx.mx_fractal_noise_vec4(q), -0.27574924, -0.25709850, 0.25352031, -0.44195784);
    sample(mx.mx_unifiednoise2d(0, p, 1, 0, 1, -1, 1), 0.31507162);
    sample(mx.mx_unifiednoise3d(1, q), 0.65081449);
    sample(mx.mx_unifiednoise3d(3, q, 1, 0, 1, 0, 1, true), 0);
    expect(() => mx.mx_fractal_noise_float(q, 17)).toThrow(/octaves/);
    expect(() => mx.mx_unifiednoise2d(4)).toThrow(/noise type/);
  });

  it("orders Worley neighbors and preserves identifiers, distance units and metrics", () => {
    sample(mx.mx_worley_noise_float_2d(), 0.74319496);
    sample(mx.mx_worley_noise_float_3d(q), 0.52032122);
    sample(mx.mx_worley_noise_float(q, 1, 1), 0.65081449);
    sample(mx.mx_worley_noise_vec2(p), 0.55233875, 0.68520240);
    sample(mx.mx_worley_noise_vec3(q), 0.27073418, 0.45553011, 0.88706879);
    sample(mx.mx_worley_noise_vec3_style(p, 1, 1), 0.09049584, 0.71762664, 0.65081449);
    sample(mx.mx_worley_noise_vec3([0, 0], 0, 2), 1, 1, 1);
    sample(mx.mx_worley_noise_vec3([0, 0], 0, 3), 0.5, 0.5, 0.5);
    sample(mx.mx_unifiednoise2d(2, p), 0.74319496);
  });

  it("does not reuse mutable expressions across loop iterations", () => {
    const sum = Fn(() => {
      const counter = toNode(1).toVar();
      Loop(3, () => { counter.addAssign(counter.mul(2)); });
      return counter;
    })();
    sample(sum, 27);
  });

  it("lowers dynamic gradients and screen derivatives to both shader dialects", () => {
    const height = mx.mx_noise_float();
    const colorNode = mx.mx_heighttonormal(height).add(mx.mx_aastep(0, height))
      .add(mx.mx_hsvtorgb(construct("vec3", [height, 1, 1])));
    const result = compileTslMaterial({ colorNode });
    expect(result.fragment).toContain("dFdx(");
    expect(result.wgsl!.fragment).toContain("dpdx(");
    for (const src of [result.fragment, result.wgsl!.fragment]) {
      expect(src).toContain("<<");
      expect(src).toContain(">>");
      expect(src).not.toMatch(/NaN|undefined/);
    }
  });
});
