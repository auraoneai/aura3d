/** MaterialX nodes built exclusively from portable TSL operations. */
import { TslNode, construct, op, swizzle, toNode, tslError, type TslInput as Input } from "./ir.js";
import { materialXNoise } from "./materialXNoise.js";

const uv = new TslNode("vec2", { k: "builtin", name: "uv" });
const time = new TslNode("float", { k: "builtin", name: "time" });
const frame = new TslNode("int", { k: "uniform", name: "mxFrame", value: 0, specType: "i32" });
const v2 = (...xs: Input[]) => construct("vec2", xs);
const v3 = (...xs: Input[]) => construct("vec3", xs);
const choose = (condition: Input, yes: Input, no: Input) => op("select", condition, yes, no);

function rotate2(point: Input, degrees: Input = 0) {
  const p = toNode(point), angle = toNode(degrees).mul(Math.PI / 180);
  const c = angle.cos(), s = angle.sin();
  return v2(p.x.mul(c).add(p.y.mul(s)), p.y.mul(c).sub(p.x.mul(s)));
}

function rotate3(point: Input, degrees: Input = 0, axis: Input = [0, 1, 0]) {
  const p = toNode(point), n = toNode(axis).normalize(), angle = toNode(degrees).mul(Math.PI / 180);
  return p.mul(angle.cos()).add(p.cross(n).mul(angle.sin())).add(n.mul(n.dot(p)).mul(angle.cos().oneMinus()));
}

function ramp(a: Input, b: Input, t: TslNode) {
  return op("mix", a, b, t.saturate());
}

function aaStep(edge: Input, x: Input) {
  const width = v2(op("dFdx", x), op("dFdy", x)).length().mul(Math.SQRT1_2);
  const safe = width.max(1e-8);
  return choose(width.equal(0), op("step", edge, x), toNode(x).smoothstep(op("sub", edge, safe), safe.add(edge)));
}

function rgbToHsv(input: Input) {
  const { x: r, y: g, z: b } = toNode(input);
  const hi = r.max(g).max(b), delta = hi.sub(r.min(g).min(b));
  const span = choose(delta.equal(0), 1, delta);
  const hue = choose(hi.equal(r), g.sub(b).div(span),
    choose(hi.equal(g), b.sub(r).div(span).add(2), r.sub(g).div(span).add(4)));
  return v3(hue.div(6).fract(), delta.div(choose(hi.equal(0), 1, hi)), hi);
}

function hsvToRgb(input: Input) {
  const { x: h, y: s, z: v } = toNode(input);
  const rgb = h.add([0, 2 / 3, 1 / 3]).fract().mul(6).sub(3).abs().sub(1).saturate();
  return op("mix", 1, rgb, s).mul(v);
}

function linearChannel(c: TslNode) {
  return choose(c.greaterThan(0.04045), c.add(0.055).max(0).div(1.055).pow(2.4), c.div(12.92));
}

export const tslMaterialX = {
  ...materialXNoise(uv, rotate2, rotate3),
  mx_add: (a: Input, b: Input = 0) => op("add", a, b),
  mx_subtract: (a: Input, b: Input = 0) => op("sub", a, b),
  mx_multiply: (a: Input, b: Input = 1) => op("mul", a, b),
  /** Nonzero divisor. */
  mx_divide: (a: Input, b: Input = 1) => op("div", a, b),
  /** Floor remainder, with the sign of the nonzero divisor. */
  mx_modulo: (a: Input, b: Input = 1) => op("mod", a, b),
  /** Nonnegative base, positive exponent at zero. */
  mx_power: (a: Input, b: Input = 1) => op("pow", a, b),
  /** Preserve the base's sign even for fractional exponents. */
  mx_safepower: (a: Input, b: Input = 1) => toNode(a).abs().pow(b).mul(toNode(a).sign()),
  mx_atan2: (y: Input = 0, x: Input = 1) => op("atan2", y, x),
  mx_contrast: (x: Input, amount: Input = 1, pivot: Input = 0.5) => toNode(x).sub(pivot).mul(amount).add(pivot),
  mx_invert: (x: Input, amount: Input = 1) => op("sub", amount, x),
  mx_ifgreater: (a: Input, b: Input, yes: Input, no: Input) => choose(op("greaterThan", a, b), yes, no),
  mx_ifgreatereq: (a: Input, b: Input, yes: Input, no: Input) => choose(op("greaterThanEqual", a, b), yes, no),
  mx_ifequal: (a: Input, b: Input, yes: Input, no: Input) => choose(op("equal", a, b), yes, no),
  mx_timer: () => time,
  /** Supply the rendered frame index with setUniform("mxFrame", index), starting at zero. */
  mx_frame: () => frame,
  mx_separate(input: Input, output: number | string | null = null) {
    if (output === null) return toNode(input);
    const key = typeof output === "number" ? "xyzw"[output] : output.toLowerCase().replace(/^out/, "");
    if (key?.length !== 1) return tslError("invalid-tsl-graph", "mx_separate needs one channel");
    return swizzle(toNode(input), key);
  },
  /** RGB is nonnegative. Hue is in turns and zero on the gray axis. */
  mx_rgbtohsv: rgbToHsv,
  /** Hue wraps in turns, saturation is in [0,1]. */
  mx_hsvtorgb: hsvToRgb,
  mx_srgb_texture_to_lin_rec709(input: Input) {
    const c = toNode(input);
    return v3(linearChannel(c.x), linearChannel(c.y), linearChannel(c.z));
  },
  /** Clockwise degrees in texture space. */
  mx_rotate2d: rotate2,
  /** Degrees about a nonzero axis using the MaterialX row-vector convention. */
  mx_rotate3d: rotate3,
  mx_transform_uv: (scale: Input = 1, offset: Input = 0, p: Input = uv) => toNode(p).mul(scale).add(offset),
  /** Inverse texture placement. Nonzero scale. Order zero applies scale first, one applies translation first. */
  mx_place2d(p: Input, pivot: Input = 0, scale: Input = 1, angle: Input = 0, offset: Input = 0, order: Input = 0) {
    const d = toNode(p).sub(pivot);
    return choose(toNode(order).equal(0), rotate2(d.div(scale), angle).sub(offset), rotate2(d.sub(offset), angle).div(scale)).add(pivot);
  },
  mx_ramplr: (l: Input, r: Input, p: Input = uv) => ramp(l, r, toNode(p).x),
  mx_ramptb: (b: Input, t: Input, p: Input = uv) => ramp(b, t, toNode(p).y),
  mx_ramp4(tl: Input, tr: Input, bl: Input, br: Input, p: Input = uv) {
    const { x, y } = toNode(p);
    return ramp(ramp(bl, br, x), ramp(tl, tr, x), y);
  },
  /** Reversed and coincident edges fall back to a hard step at high. */
  mx_smoothstep(input: Input, low: Input = 0, high: Input = 1) {
    const t = toNode(input).sub(low).div(op("sub", high, low).abs().max(1e-6)).saturate();
    return t.mul(t).mul(op("sub", 3, t.mul(2))).mix(op("step", high, input), op("step", high, low));
  },
  /** Fragment-only antialiasing using screen-space derivatives. */
  mx_aastep: aaStep,
  mx_splitlr: (l: Input, r: Input, center: Input, p: Input = uv) => op("mix", l, r, aaStep(center, toNode(p).x)),
  mx_splittb: (b: Input, t: Input, center: Input, p: Input = uv) => op("mix", b, t, aaStep(center, toNode(p).y)),
  /** Fragment-only UV-space normal encoded in [0,1]. Degenerate UVs return the flat normal. */
  mx_heighttonormal(height: Input, scale: Input = 1, p: Input = uv) {
    const tangent = (axis: "dFdx" | "dFdy") => v3(op(axis, p), op(axis, height).mul(scale).div(16));
    const n = tangent("dFdx").cross(tangent("dFdy"));
    const facing = choose(n.z.lessThan(0), n.negate(), n);
    return choose(n.dot(n).lessThan(1e-12), [0, 0, 1], facing).normalize().mul(0.5).add(0.5);
  }
};
