/**
 * r187 parity (s12) — rewrites a TSL tree into the operations the shader graph adapter accepts.
 *
 * A lit node material (`normalNode`, `roughnessNode` or `metalnessNode` set) is built by the shader graph adapter,
 * which knows the original TSL operations only. The functions added since are rewritten here from their definitions
 * into those operations, so a lit material can use them. The rewrite is a tree-to-tree step: its result is ordinary
 * TSL, evaluates to the same value on the CPU, and is what the adapter then lowers to GLSL and WGSL.
 *
 * Rewritten: the inverse trigonometric and hyperbolic functions, exp2, log2, inverseSqrt, trunc, round, degrees,
 * radians, reflect, refract, faceForward, the comparisons and logic the adapter lacks (lessThanEqual,
 * greaterThanEqual, notEqual, and, or, not), and an `Fn` whose body has no statements.
 *
 * The adapter has `dFdx` and `dFdy` itself, so the tangent frame and `normalMap` need no rewrite; `fwidth` is
 * rewritten to |dFdx| + |dFdy|.
 *
 * Not rewritten, because they cannot be expressed in the adapter's operations: hash and noise (bit operations),
 * bitwise operations, matrices, the accessors added with them, varying, int conversions, and `If` / `Loop` /
 * `Switch` blocks. The adapter reports those by name.
 */

import { TslNode, constNode, construct, isVec, op, type TslInput, type TslOpName } from "./ir.js";
import type { TslMaterialNodeOptions } from "./emit.js";

const FALSE = constNode("bool", [0]);
const TRUE = constNode("bool", [1]);
const not = (condition: TslNode): TslNode => op("select", condition, FALSE, TRUE);

/** `value` widened to `type` when it is a scalar and `type` a vector: the adapter's select needs matching branches. */
function widen(value: TslNode, type: TslNode["type"]): TslNode {
  if (value.type === type || !isVec(type) || isVec(value.type)) return value;
  return construct(type as "vec2" | "vec3" | "vec4", [value]);
}

type Rewrite = (args: readonly TslNode[], type: TslNode["type"]) => TslNode;

/** sqrt(max(1 - x^2, 0)): the other leg of a right triangle with hypotenuse 1. */
const otherLeg = (x: TslNode): TslNode => op("sqrt", op("max", op("sub", 1, op("mul", x, x)), 0));

const REWRITES: Partial<Record<TslOpName, Rewrite>> = {
  // The angle whose tangent is x is the angle of the point (1, x).
  atan: ([x]) => op("atan2", x!, 1),
  // For a point on the unit circle with sine x the cosine is sqrt(1 - x^2), and the reverse.
  asin: ([x]) => op("atan2", x!, otherLeg(x!)),
  acos: ([x]) => op("atan2", otherLeg(x!), x!),
  sinh: ([x]) => op("mul", op("sub", op("exp", x!), op("exp", op("negate", x!))), 0.5),
  cosh: ([x]) => op("mul", op("add", op("exp", x!), op("exp", op("negate", x!))), 0.5),
  // 1 - 2 / (e^(2x) + 1): stays finite for large |x|, where (e^(2x) - 1) / (e^(2x) + 1) overflows.
  tanh: ([x]) => op("sub", 1, op("div", 2, op("add", op("exp", op("mul", x!, 2)), 1))),
  // sign(x) ln(|x| + sqrt(x^2 + 1)): the symmetric form keeps precision for negative x.
  asinh: ([x]) => op("mul", op("sign", x!), op("log", op("add", op("abs", x!), op("sqrt", op("add", op("mul", x!, x!), 1))))),
  acosh: ([x]) => op("log", op("add", x!, op("sqrt", op("sub", op("mul", x!, x!), 1)))),
  atanh: ([x]) => op("mul", op("log", op("div", op("add", 1, x!), op("sub", 1, x!))), 0.5),
  exp2: ([x]) => op("exp", op("mul", x!, Math.LN2)),
  log2: ([x]) => op("mul", op("log", x!), 1 / Math.LN2),
  inverseSqrt: ([x]) => op("div", 1, op("sqrt", x!)),
  trunc: ([x]) => op("mul", op("sign", x!), op("floor", op("abs", x!))),
  // Round half up, then step back by one where x was exactly halfway and the result is odd (ties go to even).
  round: ([x]) => {
    const up = op("floor", op("add", x!, 0.5));
    const part = op("fract", x!);
    const halfway = op("mul", op("step", 0.5, part), op("step", part, 0.5));
    return op("sub", up, op("mul", halfway, op("mod", up, 2)));
  },
  // |dFdx| + |dFdy|
  fwidth: ([x]) => op("add", op("abs", op("dFdx", x!)), op("abs", op("dFdy", x!))),
  degrees: ([x]) => op("mul", x!, 180 / Math.PI),
  radians: ([x]) => op("mul", x!, Math.PI / 180),
  // I - 2 dot(N, I) N
  reflect: ([incident, normal]) => op("sub", incident!, op("mul", normal!, op("mul", op("dot", normal!, incident!), 2))),
  // k = 1 - eta^2 (1 - dot(N, I)^2); the zero vector when k < 0, else eta I - (eta dot(N, I) + sqrt(k)) N
  refract: ([incident, normal, eta], type) => {
    const d = op("dot", normal!, incident!);
    const k = op("sub", 1, op("mul", op("mul", eta!, eta!), op("sub", 1, op("mul", d, d))));
    const bent = op("sub", op("mul", incident!, eta!), op("mul", normal!, op("add", op("mul", eta!, d), op("sqrt", op("max", k, 0)))));
    return op("select", op("lessThan", k, 0), widen(constNode("float", [0]), type), bent);
  },
  // N when dot(Nref, I) < 0, else -N
  faceForward: ([normal, incident, reference]) => op("select", op("lessThan", op("dot", reference!, incident!), 0), normal!, op("negate", normal!)),
  not: ([a]) => not(a!),
  and: ([a, b]) => op("select", a!, b!, FALSE),
  or: ([a, b]) => op("select", a!, TRUE, b!),
  lessThanEqual: ([a, b]) => not(op("greaterThan", a!, b!)),
  greaterThanEqual: ([a, b]) => not(op("lessThan", a!, b!)),
  notEqual: ([a, b]) => not(op("equal", a!, b!))
};

/** Rewrites one tree; nodes that need no change are returned as they are, so uniform nodes keep their identity. */
export function lowerTslNodeForShaderGraph(input: TslInput, memo: Map<TslNode, TslNode> = new Map()): TslInput {
  if (!(input instanceof TslNode)) return input;
  const visit = (node: TslNode): TslNode => {
    const known = memo.get(node);
    if (known) return known;
    const d = node.data;
    let result = node;
    switch (d.k) {
      case "swizzle": {
        const src = visit(d.src);
        if (src !== d.src) result = new TslNode(node.type, { k: "swizzle", src, comps: d.comps });
        break;
      }
      case "construct": {
        const args = d.args.map(visit);
        if (args.some((arg, index) => arg !== d.args[index])) result = new TslNode(node.type, { k: "construct", args });
        break;
      }
      case "texture": {
        const uv = visit(d.uv);
        if (uv !== d.uv) result = new TslNode(node.type, { k: "texture", sampler: d.sampler, uv });
        break;
      }
      case "op": {
        const args = d.args.map(visit);
        const rewrite = REWRITES[d.op];
        if (rewrite) result = rewrite(args, node.type);
        else if (args.some((arg, index) => arg !== d.args[index])) result = new TslNode(node.type, { k: "op", op: d.op, args });
        break;
      }
      case "call":
        // An Fn that only returns an expression is that expression.
        if (d.block.length === 0) result = visit(d.result);
        break;
      default:
        break;
    }
    memo.set(node, result);
    return result;
  };
  return visit(input);
}

const NODE_SLOTS = ["colorNode", "emissiveNode", "opacityNode", "positionNode", "normalNode", "roughnessNode", "metalnessNode"] as const;

/**
 * The options of a node material with every slot rewritten for the shader graph adapter (see the module comment).
 *
 * @example
 * import { material, tsl } from "@aura3d/engine";
 *
 * // A lit node material may use the rewritten functions: the shader graph migration applies this step for it.
 * material.node({ colorNode: tsl.vec3(1, 0.4, 0.2), roughnessNode: tsl.tanh(tsl.uv().x.mul(2)) });
 */
export function lowerTslOptionsForShaderGraph(options: TslMaterialNodeOptions): TslMaterialNodeOptions {
  const memo = new Map<TslNode, TslNode>();
  const lowered: Record<string, unknown> = { ...options };
  for (const slot of NODE_SLOTS) {
    if (options[slot] !== undefined) lowered[slot] = lowerTslNodeForShaderGraph(options[slot]!, memo);
  }
  return lowered as TslMaterialNodeOptions;
}
