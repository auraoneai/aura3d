import { constNode, construct, dimOf, isVec, op, toNode, tslError, type TslInput, type TslNode } from "./ir.js";

export type Mask = TslInput | readonly (TslNode | boolean)[];
/** Boolean lanes stay separate so a reduction never converts an integer mask to float. */
function reduceMask(input: Mask, operation: "and" | "or"): TslNode {
  const test = (x: TslNode) => {
    switch (x.type) {
      case "bool": return x;
      case "float": return x.notEqual(0);
      case "int": return x.notEqual(constNode("int", [0]));
      case "uint": return x.notEqual(constNode("uint", [0]));
      default: return tslError("tsl-type-mismatch", "Mask components must be scalar");
    }
  };
  if (Array.isArray(input)) {
    if (input.length < 2 || input.length > 4) return tslError("tsl-type-mismatch", "Mask needs two to four lanes");
    return input.map(x => test(toNode(x))).reduce((a, b) => op(operation, a, b));
  }
  const node = toNode(input as TslInput);
  if (!isVec(node.type)) return test(node);
  return (["x", "y", "z", "w"] as const).slice(0, dimOf(node.type))
    .map(key => test(node[key])).reduce((a, b) => op(operation, a, b));
}

function bitcast(input: TslInput, target?: "float" | "int" | "uint"): TslNode {
  const x = toNode(input);
  if (x.type === "float") {
    if (target === "float") return x;
    if (target === "uint") return op("floatBitsToUint", x);
    return op("floatBitsToInt", x);
  }
  if (x.type === "int") {
    if (target === "int") return x;
    if (target === "uint") return op("toUint", x);
    return op("intBitsToFloat", x);
  }
  if (x.type === "uint") {
    if (target === "uint") return x;
    if (target === "int") return op("toInt", x);
    return op("uintBitsToFloat", x);
  }
  return tslError("tsl-type-mismatch", "bitcast needs a float, int, or uint scalar");
}

/** Matrix on the left uses column vectors. With a row vector on the left, preserve that order. */
function transformDirection(a: TslInput, b: TslInput): TslNode {
  const left = toNode(a), right = toNode(b);
  const row = left.type === "vec3";
  const matrix = row ? right : left, direction = row ? left : right;
  if (direction.type !== "vec3" || (matrix.type !== "mat3" && matrix.type !== "mat4")) {
    return tslError("tsl-type-mismatch", "transformDirection needs a vec3 and a mat3 or mat4");
  }
  const v = matrix.type === "mat4" ? construct("vec4", [direction, 0]) : direction;
  const result = row ? v.mul(matrix) : matrix.mul(v);
  return (matrix.type === "mat4" ? result.xyz : result).normalize();
}

function update(x: TslNode, delta: 1 | -1, after: boolean): TslNode {
  if (x.data.k !== "var" || (x.type !== "int" && x.type !== "float" && !isVec(x.type))) {
    return tslError("tsl-type-mismatch", "Increment and decrement require a mutable numeric variable");
  }
  const old = after ? x.toVar() : undefined;
  x.addAssign(x.type === "int" ? constNode("int", [delta]) : delta);
  // Preserve the value at this statement if a later assignment changes x.
  return old ?? x.toVar();
}

function triNoise3D(point: TslInput, speed: TslInput = 1, time: TslInput = 0): TslNode {
  let p = toNode(point);
  const phase = op("mul", speed, time);
  if (p.type !== "vec3" || phase.type !== "float") return tslError("tsl-type-mismatch", "triNoise3D needs vec3 position and scalar speed and time");
  const tri = (x: TslNode) => x.fract().sub(0.5).abs();
  let base = p, value = toNode(0), scale = 1.4;
  for (let i = 0; i < 4; i++) {
    const warp = construct("vec3", [tri(base.z.add(tri(base.y))), tri(base.z.add(tri(base.x))), tri(base.y.add(tri(base.x)))]);
    p = p.add(warp.add(phase));
    base = base.mul(1.8);
    scale *= 1.5;
    p = p.mul(1.2);
    value = value.add(tri(p.z.add(tri(p.x.add(tri(p.y))))).div(scale));
    base = base.add(0.14);
  }
  return value;
}

export const shaderMath = {
  all: (x: Mask) => reduceMask(x, "and"),
  any: (x: Mask) => reduceMask(x, "or"),
  bitcast, transformDirection, triNoise3D,
  increment: (x: TslNode) => update(x, 1, false),
  decrement: (x: TslNode) => update(x, -1, false),
  incrementBefore: (x: TslNode) => update(x, 1, false),
  decrementBefore: (x: TslNode) => update(x, -1, false),
  incrementAfter: (x: TslNode) => update(x, 1, true),
  decrementAfter: (x: TslNode) => update(x, -1, true),
  parabola(x: TslInput, k: TslInput) {
    return toNode(x).mul(4).mul(toNode(x).oneMinus()).pow(k);
  },
  gain(x: TslInput, k: TslInput) {
    const t = toNode(x);
    const y = t.min(t.oneMinus()).mul(2).pow(k).mul(0.5);
    return y.mix(y.oneMinus(), op("step", 0.5, t));
  },
  pcurve(x: TslInput, a: TslInput, b: TslInput) {
    const t = toNode(x), sum = op("add", a, b);
    return t.mul(sum).div(a).pow(a).mul(t.oneMinus().mul(sum).div(b).pow(b));
  },
  /** Windowed sinc with the removable singularity at x=1 filled analytically. */
  sinc(x: TslInput, k: TslInput) {
    const angle = toNode(x).sub(1).mul(k).mul(Math.PI).abs();
    const safe = angle.max(1e-6);
    return safe.sin().div(safe);
  }
};
