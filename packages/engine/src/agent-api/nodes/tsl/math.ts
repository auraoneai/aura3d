/**
 * r187 parity (s12) — the math half of the `tsl` namespace added on top of the original subset. Every function here
 * lowers to GLSL 300 es and to WGSL; functions that neither language has are composed from ones both have, so one
 * source gives one result on WebGL2 and WebGPU. Implemented from the mathematical definitions and the two shading
 * language specifications.
 */

import { TslNode, constNode, dimOf, isVec, op, tslError, toNode, type TslInput, type TslOpName } from "./ir.js";
import { shaderMath } from "./shaderMath.js";
import { viewMath } from "./viewMath.js";
import { proceduralMath } from "./procedural.js";

const unary = (name: TslOpName) => (x: TslInput): TslNode => op(name, x);
const binary = (name: TslOpName) => (a: TslInput, b: TslInput): TslNode => op(name, a, b);

/** A whole JavaScript number passed to a bitwise function is an int literal (a plain number is a float elsewhere). */
const asInt = (value: TslInput): TslInput => (typeof value === "number" && Number.isInteger(value) ? constNode("int", [value]) : value);
const bitUnary = (name: TslOpName) => (x: TslInput): TslNode => op(name, asInt(x));
const bitBinary = (name: TslOpName) => (a: TslInput, b: TslInput): TslNode => op(name, asInt(a), asInt(b));

/**
 * A lattice value in 0..1 for an integer cell, hashing one axis at a time: hash(x + q(hash(y + q(hash(z))))), where
 * q keeps 20 bits of a hash as a number below 4096 with 8 fractional bits. Every seed is then exactly representable
 * in a 32-bit float for cells within 32768 of the origin, so all back ends hash the same bits, and two different
 * cells share a value only by chance (a plain weighted sum of the coordinates would make distant cells collide).
 */
const quantize = (hashed: TslNode): TslNode => op("div", op("floor", op("mul", hashed, 1048576)), 256);

function valueNoise(input: TslInput): TslNode {
  const point = toNode(input);
  if (point.type !== "float" && point.type !== "vec2" && point.type !== "vec3") {
    tslError("tsl-type-mismatch", `noise() takes a float, vec2 or vec3 coordinate (got ${point.type})`);
  }
  const cell = op("floor", point);
  const local = op("fract", point);
  // Smooth interpolation weight 3t^2 - 2t^3 (zero slope at the lattice points).
  const weight = local.mul(local).mul(op("sub", 3, local.mul(2)));
  if (point.type === "float") return op("mix", op("hash", cell), op("hash", cell.add(1)), weight);
  // One node per row (and per plane), shared by the corners on it, so each is computed once.
  const plane = point.type === "vec3" ? [0, 1].map((oz) => quantize(op("hash", cell.z.add(oz)))) : [undefined];
  const rows = plane.map((offset) => [0, 1].map((oy) => {
    const y = cell.y.add(oy);
    return quantize(op("hash", offset ? y.add(offset) : y));
  }));
  const corner = (ox: number, oy: number, oz = 0): TslNode => op("hash", cell.x.add(ox).add(rows[oz]![oy]!));
  const slice = (oz: number): TslNode =>
    op("mix", op("mix", corner(0, 0, oz), corner(1, 0, oz), weight.x), op("mix", corner(0, 1, oz), corner(1, 1, oz), weight.x), weight.y);
  return point.type === "vec2" ? slice(0) : op("mix", slice(0), slice(1), weight.z);
}

/** The names `tslMath` adds to `tsl` (also listed by `tsl.supportedNames`). */
export const TSL_MATH_NAMES = [
  ...Object.keys(shaderMath) as (keyof typeof shaderMath)[],
  ...Object.keys(viewMath) as (keyof typeof viewMath)[],
  "modInt", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
  "exp2", "log2", "inverseSqrt", "trunc", "round", "degrees", "radians", "cbrt", "reciprocal",
  "pow2", "pow3", "pow4", "lengthSq", "difference", "reflect", "refract", "faceForward",
  "dFdx", "dFdy", "fwidth", "hash", "rand", "noise", "bayer", "curlNoise", "voronoiNoise",
  "bitAnd", "bitOr", "bitXor", "bitNot", "shiftLeft", "shiftRight", "xor", "equals",
  "mixElement", "stepElement", "smoothstepElement",
  "PI", "TWO_PI", "HALF_PI", "EPSILON", "INFINITY"
] as const;

export const tslMath = {
  ...shaderMath,
  ...viewMath,
  modInt: bitBinary("modInt"),
  ...proceduralMath,
  /**
   * Arc sine in radians, for x in -1..1.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.asin(tsl.uv().x), 0, 0) });
   */
  asin: unary("asin"),
  /**
   * Arc cosine in radians, for x in -1..1.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.acos(tsl.uv().x).div(tsl.PI), 0, 0) });
   */
  acos: unary("acos"),
  /**
   * Arc tangent in radians. With two arguments it is the angle of the point (x, y), like `atan2(y, x)`.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.atan(tsl.uv().y, tsl.uv().x), 0, 0) });
   */
  atan: (y: TslInput, x?: TslInput): TslNode => (x === undefined ? op("atan", y) : op("atan2", y, x)),
  /**
   * Hyperbolic sine.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.sinh(tsl.uv().x), 0, 0) });
   */
  sinh: unary("sinh"),
  /**
   * Hyperbolic cosine.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.cosh(tsl.uv().x).sub(1), 0, 0) });
   */
  cosh: unary("cosh"),
  /**
   * Hyperbolic tangent.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.tanh(tsl.uv().x.mul(3)), 0, 0) });
   */
  tanh: unary("tanh"),
  /**
   * Inverse hyperbolic sine.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.asinh(tsl.uv().x), 0, 0) });
   */
  asinh: unary("asinh"),
  /**
   * Inverse hyperbolic cosine, for x of 1 or more.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.acosh(tsl.uv().x.add(1)), 0, 0) });
   */
  acosh: unary("acosh"),
  /**
   * Inverse hyperbolic tangent, for x strictly between -1 and 1.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.atanh(tsl.uv().x.mul(0.9)), 0, 0) });
   */
  atanh: unary("atanh"),
  /**
   * 2 raised to the power x.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.exp2(tsl.uv().x).sub(1), 0, 0) });
   */
  exp2: unary("exp2"),
  /**
   * Base 2 logarithm, for x above 0.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.log2(tsl.uv().x.add(1)), 0, 0) });
   */
  log2: unary("log2"),
  /**
   * 1 / sqrt(x), for x above 0.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.inverseSqrt(tsl.uv().x.add(1)), 0, 0) });
   */
  inverseSqrt: unary("inverseSqrt"),
  /**
   * The integer part of x, rounding toward zero.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.trunc(tsl.uv().x.mul(4)).div(4), 0, 0) });
   */
  trunc: unary("trunc"),
  /**
   * The nearest integer; a value exactly halfway goes to the even neighbour, on both back ends.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.round(tsl.uv().x.mul(4)).div(4), 0, 0) });
   */
  round: unary("round"),
  /**
   * Radians to degrees.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.degrees(tsl.uv().x).div(60), 0, 0) });
   */
  degrees: unary("degrees"),
  /**
   * Degrees to radians.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.sin(tsl.radians(tsl.uv().x.mul(90))), 0, 0) });
   */
  radians: unary("radians"),
  /**
   * Cube root, defined for negative x too: sign(x) * |x|^(1/3).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.cbrt(tsl.uv().x), 0, 0) });
   */
  cbrt: (x: TslInput): TslNode => op("mul", op("sign", x), op("pow", op("abs", x), 1 / 3)),
  /**
   * 1 / x.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.reciprocal(tsl.uv().x.add(1)), 0, 0) });
   */
  reciprocal: (x: TslInput): TslNode => op("div", 1, x),
  /**
   * x squared, by multiplication (exact for negative x, unlike `pow`).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.pow2(tsl.uv().x), 0, 0) });
   */
  pow2: (x: TslInput): TslNode => op("mul", x, x),
  /**
   * x cubed, by multiplication.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.pow3(tsl.uv().x), 0, 0) });
   */
  pow3: (x: TslInput): TslNode => op("mul", op("mul", x, x), x),
  /**
   * x to the fourth power, by multiplication.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.pow4(tsl.uv().x), 0, 0) });
   */
  pow4: (x: TslInput): TslNode => { const squared = op("mul", x, x); return op("mul", squared, squared); },
  /**
   * Squared length of a vector, dot(v, v): cheaper than `length` when only comparing distances.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.lengthSq(tsl.uv().sub(0.5)), 0, 0) });
   */
  lengthSq: (v: TslInput): TslNode => op("dot", v, v),
  /**
   * Absolute difference |a - b|.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.difference(tsl.uv().x, 0.5), 0, 0) });
   */
  difference: (a: TslInput, b: TslInput): TslNode => op("abs", op("sub", a, b)),
  /**
   * Reflects the incident vector about a unit normal: I - 2 * dot(N, I) * N.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.reflect(tsl.positionWorld.sub(tsl.cameraPosition).normalize(), tsl.normalWorld).mul(0.5).add(0.5) });
   */
  reflect: binary("reflect"),
  /**
   * Refracts a unit incident vector through a unit normal for the ratio of indices of refraction `eta`; the zero
   * vector on total internal reflection.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.refract(tsl.positionWorld.sub(tsl.cameraPosition).normalize(), tsl.normalWorld, 1 / 1.5).mul(0.5).add(0.5) });
   */
  refract: (incident: TslInput, normal: TslInput, eta: TslInput): TslNode => op("refract", incident, normal, eta),
  /**
   * Returns `normal` when it faces against the incident vector (dot(reference, incident) below 0), else `-normal`.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.faceForward(tsl.normalWorld, tsl.positionWorld.sub(tsl.cameraPosition), tsl.normalWorld).mul(0.5).add(0.5) });
   */
  faceForward: (normal: TslInput, incident: TslInput, reference: TslInput): TslNode => op("faceForward", normal, incident, reference),
  /**
   * Change of x per pixel to the right. Fragment stage only, and not inside an `If` or `Loop` body.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.dFdx(tsl.uv().x).mul(100), 0, 0) });
   */
  dFdx: unary("dFdx"),
  /**
   * Change of x per pixel upward on screen (the same direction on WebGL2 and WebGPU). Fragment stage only.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(0, tsl.dFdy(tsl.uv().y).mul(100), 0) });
   */
  dFdy: unary("dFdy"),
  /**
   * |dFdx(x)| + |dFdy(x)|: how much x changes across one pixel. Fragment stage only.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.smoothstep(0, tsl.fwidth(tsl.uv().x).mul(2), tsl.uv().x.sub(0.5).abs())) });
   */
  fwidth: unary("fwidth"),
  /**
   * A repeatable pseudo-random number in 0..1 for a float seed. The seed's bits go through an integer mixer, so the
   * same seed gives the same number on the CPU (`tsl.evaluate`), on WebGL2 and on WebGPU. Use seeds that are exact
   * (integers, or values built from `floor`): a seed that differs by one bit gives an unrelated number.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.hash(tsl.floor(tsl.uv().x.mul(8)))) });
   */
  hash: unary("hash"),
  /**
   * The common one-line white noise for a vec2: fract(sin(dot(p, (12.9898, 78.233))) * 43758.5453). Its low bits
   * depend on the GPU's `sin`, so it is not repeatable across back ends; use `hash` or `noise` where that matters.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.rand(tsl.uv())) });
   */
  rand: (point: TslInput): TslNode => {
    const node = toNode(point);
    if (node.type !== "vec2") tslError("tsl-type-mismatch", `rand() takes a vec2 (got ${node.type})`);
    return op("fract", op("mul", op("sin", op("dot", node, constNode("vec2", [12.9898, 78.233]))), 43758.5453));
  },
  /**
   * Smooth value noise in 0..1 for a float, vec2 or vec3 coordinate: `hash` at the integer lattice points, blended
   * with a smooth weight, so it is continuous and does not tile. One unit of the coordinate is one lattice cell:
   * scale the coordinate to set the feature size. Repeatable across the CPU, WebGL2 and WebGPU.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.noise(tsl.uv().mul(8))) });
   */
  noise: valueNoise,
  /**
   * Bitwise AND of two ints. In the bitwise functions a whole JavaScript number is an int literal.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.bitAnd(tsl.int(tsl.uv().x.mul(8)), 1))) });
   */
  bitAnd: bitBinary("bitAnd"),
  /**
   * Bitwise OR of two ints.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.bitOr(tsl.int(tsl.uv().x.mul(4)), 4)).div(8)) });
   */
  bitOr: bitBinary("bitOr"),
  /**
   * Bitwise exclusive OR of two ints.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.bitXor(tsl.int(tsl.uv().x.mul(8)), tsl.int(tsl.uv().y.mul(8)))).div(8)) });
   */
  bitXor: bitBinary("bitXor"),
  /**
   * Bitwise complement of an int.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.bitAnd(tsl.bitNot(tsl.int(tsl.uv().x.mul(8))), 7)).div(8)) });
   */
  bitNot: bitUnary("bitNot"),
  /**
   * An int shifted left by a count of 0..31 bits.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.shiftLeft(1, tsl.int(tsl.uv().x.mul(4)))).div(16)) });
   */
  shiftLeft: bitBinary("shiftLeft"),
  /**
   * An int shifted right by a count of 0..31 bits (sign-extending).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.float(tsl.shiftRight(tsl.int(tsl.uv().x.mul(16)), 2)).div(4)) });
   */
  shiftRight: bitBinary("shiftRight"),
  /**
   * Logical exclusive OR of two bools.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.select(tsl.xor(tsl.uv().x.greaterThan(0.5), tsl.uv().y.greaterThan(0.5)), tsl.vec3(1, 1, 1), tsl.vec3(0, 0, 0)) });
   */
  xor: (a: TslInput, b: TslInput): TslNode => {
    const left = toNode(a);
    const right = toNode(b);
    if (left.type !== "bool" || right.type !== "bool") tslError("tsl-type-mismatch", "xor() needs two bool operands");
    return op("notEqual", left, right);
  },
  /**
   * True when two values are equal; two vectors are equal when every component is.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.select(tsl.equals(tsl.floor(tsl.uv().mul(2)), tsl.vec2(1, 1)), tsl.vec3(1, 1, 1), tsl.vec3(0, 0, 0)) });
   */
  equals: (a: TslInput, b: TslInput): TslNode => {
    const left = toNode(a);
    const right = toNode(b);
    if (isVec(left.type) !== isVec(right.type) || (isVec(left.type) && left.type !== right.type)) {
      tslError("tsl-type-mismatch", `equals() compares two values of one type (got ${left.type} and ${right.type})`);
    }
    if (!isVec(left.type)) return op("equal", left, right);
    // Compared one component at a time and joined with `and`, so the CPU value, the folded constant and both shader
    // languages agree for vectors.
    const components = (["x", "y", "z", "w"] as const).slice(0, dimOf(left.type));
    return components.map((key) => op("equal", left[key], right[key])).reduce((all, next) => op("and", all, next));
  },
  /**
   * `mix` with the blend factor first, for chaining from the factor: mixElement(t, a, b) is mix(a, b, t).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.mixElement(tsl.uv().x, tsl.vec3(1, 0, 0), tsl.vec3(0, 0, 1)) });
   */
  mixElement: (t: TslInput, a: TslInput, b: TslInput): TslNode => op("mix", a, b, t),
  /**
   * `step` with the value first: stepElement(x, edge) is step(edge, x).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.stepElement(tsl.uv().x, 0.5)) });
   */
  stepElement: (x: TslInput, edge: TslInput): TslNode => op("step", edge, x),
  /**
   * `smoothstep` with the value first: smoothstepElement(x, low, high) is smoothstep(low, high, x).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.smoothstepElement(tsl.uv().x, 0.25, 0.75)) });
   */
  smoothstepElement: (x: TslInput, low: TslInput, high: TslInput): TslNode => op("smoothstep", low, high, x),
  /**
   * The constant pi.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.sin(tsl.uv().x.mul(tsl.PI))) });
   */
  PI: constNode("float", [Math.PI]),
  /**
   * The constant 2 * pi, one full turn in radians.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.sin(tsl.uv().x.mul(tsl.TWO_PI)).mul(0.5).add(0.5)) });
   */
  TWO_PI: constNode("float", [Math.PI * 2]),
  /**
   * The constant pi / 2, a quarter turn in radians.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.sin(tsl.uv().x.mul(tsl.HALF_PI))) });
   */
  HALF_PI: constNode("float", [Math.PI / 2]),
  /**
   * A small positive number (1e-6) for guarding divisions.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.div(tsl.uv().x, tsl.max(tsl.uv().y, tsl.EPSILON)).saturate()) });
   */
  EPSILON: constNode("float", [1e-6]),
  /**
   * A large finite number (1e6) standing in for infinity, which a shader literal cannot hold.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.min(tsl.reciprocal(tsl.uv().x), tsl.INFINITY).div(tsl.INFINITY)) });
   */
  INFINITY: constNode("float", [1e6])
};
