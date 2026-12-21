/**
 * r187 parity (s12) — rewrites a TSL tree into the operations the shader graph adapter accepts.
 *
 * A lit node material (`normalNode`, `roughnessNode` or `metalnessNode` set) is built by the shader graph adapter,
 * which knows the original TSL operations only. The functions added since are rewritten here from their definitions
 * into those operations, so a lit material can use them. The rewrite is a tree-to-tree step: its result is ordinary
 * TSL, evaluates to the same value on the CPU, and is what the adapter then lowers to GLSL and WGSL.
 *
 * Bounded loops become successive immutable values. Each branch reads the same incoming
 * values and joins its assignments with select. Dynamic bounds require the direct emitter.
 */

import { assertRegisteredCall } from "./operations.js";
import { graphFailure } from "../../materials/graphAdapter.js";
import { TSL_MAX_STATIC_LOOP, type TslBlock, TslNode, constNode, construct, isVec, op, type TslInput, type TslOpName } from "./ir.js";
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
  type Scope = Map<TslNode, TslNode>;
  const unsupported = (message: string): never => {
    graphFailure({ code: "legacy-unsupported", message });
  };
  const active = new Set<TslNode>();
  let remaining = TSL_MAX_STATIC_LOOP;
  function execute(block: TslBlock, scope: Scope): void {
    // A memoized expression can depend on any local. Keep the bindings across
    // assignments, but always resolve a new RHS against the current snapshot.
    const read = (node: TslNode) => resolve(node, new Map(scope));
    for (const stmt of block) {
      switch (stmt.s) {
        case "decl":
          if (stmt.node.data.k !== "var") return unsupported("Invalid TSL variable declaration");
          scope.set(stmt.node, read(stmt.node.data.init));
          break;
        case "assign": {
          const current = scope.get(stmt.target);
          if (!current) return unsupported("Assignment outside the current TSL function");
          let value = read(stmt.value);
          if (current.type === "float" && (value.type === "int" || value.type === "uint")) value = op("toFloat", value);
          const compound = { "+": "add", "-": "sub", "*": "mul", "/": "div" } as const;
          scope.set(stmt.target, stmt.op ? op(compound[stmt.op], current, value) : value);
          break;
        }
        case "if": {
          const branch = (body: TslBlock) => {
            const local = new Map(scope);
            execute(body, local);
            return local;
          };
          const merged = branch(stmt.otherwise ?? []);
          for (const { cond, block } of [...stmt.branches].reverse()) {
            const predicate = read(cond);
            const taken = branch(block);
            for (const key of scope.keys()) {
              const yes = taken.get(key)!, no = merged.get(key)!;
              if (yes !== no) merged.set(key, op("select", predicate, yes, no));
            }
          }
          for (const key of scope.keys()) scope.set(key, merged.get(key)!);
          break;
        }
        case "loop": {
          const start = read(stmt.start).data, end = read(stmt.end).data;
          if (start.k !== "const" || end.k !== "const") return unsupported("Persistent Loop requires static integer bounds");
          for (let i = start.value[0]!; i < end.value[0]!; ++i) {
            if (--remaining < 0) return unsupported("Persistent Loop exceeds the static expansion limit");
            const local = new Map(scope);
            local.set(stmt.index, constNode("int", [i]));
            execute(stmt.block, local);
            for (const key of scope.keys()) scope.set(key, local.get(key)!);
          }
          break;
        }
        default: return unsupported("Unsupported persistent TSL control flow");
      }
    }
  }
  function resolve(node: TslNode, memo: Scope): TslNode {
    const visit = (child: TslNode) => resolve(child, memo);
    const known = memo.get(node);
    if (known) return known;
    if (active.has(node)) graphFailure({ code: "cycle", message: "TSL graph contains an object cycle" });
    active.add(node);
    const d = node.data;
    let result = node;
    switch (d.k) {
      case "swizzle": {
        const src = visit(d.src);
        if (src !== d.src) result = new TslNode(node.type, { k: "swizzle", src, comps: d.comps });
        break;
      }
      case "matrix": case "construct": {
        const args = d.args.map(visit);
        if (args.some((arg, index) => arg !== d.args[index])) result = new TslNode(node.type, { ...d, args });
        break;
      }
      case "texture": {
        const uv = visit(d.uv);
        const level = d.level ? visit(d.level) : undefined;
        const gradients = d.gradients ? [visit(d.gradients[0]), visit(d.gradients[1])] as const : undefined;
        const changed = uv !== d.uv || level !== d.level
          || (gradients !== undefined && (gradients[0] !== d.gradients![0] || gradients[1] !== d.gradients![1]));
        if (changed) {
          result = new TslNode(node.type, {
            k: "texture",
            sampler: d.sampler,
            uv,
            ...(level ? { level } : {}),
            ...(gradients ? { gradients } : {})
          });
        }
        break;
      }
      case "varying": {
        const src = visit(d.src);
        if (src !== d.src) result = new TslNode(node.type, { k: "varying", src, interpolation: d.interpolation });
        break;
      }
      case "textureQuery": {
        const level = visit(d.level);
        const coord = d.coord ? visit(d.coord) : undefined;
        if (level !== d.level || coord !== d.coord) result = new TslNode(node.type, { k: "textureQuery", query: d.query, sampler: d.sampler, level, ...(coord ? { coord } : {}) });
        break;
      }
      case "element": {
        const index = visit(d.index);
        if (index !== d.index) result = new TslNode(node.type, { k: "element", array: d.array, index });
        break;
      }
      case "op": {
        const args = d.args.map(visit);
        const rewrite = Object.hasOwn(REWRITES, d.op) ? REWRITES[d.op] : undefined;
        if (rewrite) result = rewrite(args, node.type);
        else if (args.some((arg, index) => arg !== d.args[index])) result = op(d.op, ...args);
        break;
      }
      case "call": {
        assertRegisteredCall(node);
        if (d.native) {
          const args = d.args.map(visit);
          const loweredResult = visit(d.result);
          if (args.some((arg, index) => arg !== d.args[index]) || loweredResult !== d.result) {
            result = new TslNode(node.type, { k: "call", args, block: d.block, result: loweredResult, native: d.native });
          }
          break;
        }
        if (!d.block.length) result = visit(d.result);
        else {
          const scope = new Map<TslNode, TslNode>();
          for (const [key, value] of memo) {
            if (key.data.k === "var" || key.data.k === "loopIndex") scope.set(key, value);
          }
          for (const arg of d.args) scope.set(arg, visit(arg));
          execute(d.block, scope);
          for (const [key, value] of scope) {
            if (key.data.k === "var" && memo.has(key) && value !== memo.get(key)) {
              return unsupported("Persistent functions cannot write captured variables");
            }
          }
          result = resolve(d.result, scope);
        }
        break;
      }
      default:
        break;
    }
    active.delete(node);
    memo.set(node, result);
    return result;
  }
  return resolve(input, memo);
}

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
  for (const [slot, value] of Object.entries(options)) {
    if (slot.endsWith("Node") && value instanceof TslNode) lowered[slot] = lowerTslNodeForShaderGraph(value, memo);
  }
  return lowered as TslMaterialNodeOptions;
}
