import {
  Break,
  Continue,
  Discard,
  Fn,
  Return,
  TslNode,
  constNode,
  construct,
  isRecordingBlock,
  op,
  swizzle,
  toNode,
  tslError,
  varyingNode,
  type TslInput,
  type TslType
} from "./ir.js";

type Fields = Readonly<Record<string, TslInput>>;
type Nodes<T> = { readonly [K in keyof T]: TslNode };
const invalid = (why: string): never => tslError("invalid-tsl-graph", why);
const checkName = (name: string) => {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) invalid(`Invalid graph identifier "${name}"`);
};

/** Structures are lowered field by field. Unused fields cost no shader instructions. */
function struct<T extends Fields>(fields: T): Nodes<T> {
  return Object.freeze(Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    checkName(key);
    return [key, toNode(value)];
  }))) as Nodes<T>;
}

type Layout = Readonly<Record<string, Exclude<TslType, "sampler2D" | "samplerCube" | "sampler3D">>>;

/** Named parameters with checked types and an inline lexical statement block. */
function defineFunction<T extends Layout>(layout: T, output: TslType, body: (args: Nodes<T>) => TslInput) {
  const keys = Object.keys(layout);
  const invoke = Fn((...args) => body(Object.fromEntries(keys.map((k, i) => [k, args[i]])) as Nodes<T>));
  return (values: { readonly [K in keyof T]: TslInput }) => {
    const inputs = struct(values);
    if (Object.keys(inputs).length !== keys.length || keys.some(k => inputs[k]?.type !== layout[k])) {
      return tslError("tsl-type-mismatch", "Function arguments must match the named parameter types");
    }
    const result = invoke(...keys.map(k => inputs[k]!));
    if (result.type !== output) return tslError("tsl-type-mismatch", `Expected ${output} function result, got ${result.type}`);
    return result;
  };
}

/** One overload of `overloadingFn`: the parameter types it accepts and the function (a `Fn`) it calls. */
export interface TslOverload {
  readonly inputs: readonly TslType[];
  readonly fn: (...args: TslInput[]) => TslNode;
}

/**
 * `overloadingFn(overloads)`: one callable that picks, per call, the first overload whose parameter types equal the
 * argument types (three.js `overloadingFn`, which picks by each `Fn`'s layout). An overload given as a bare function
 * has no declared types and is tried in order: the first that builds without a type mismatch is used. No match
 * throws `tsl-type-mismatch` naming the argument types. The choice happens while the graph is built, so the shader
 * contains only the chosen body.
 * @example
 * import { material, tsl } from "@aura3d/engine";
 *
 * const brighten = tsl.overloadingFn([
 *   { inputs: ["float"], fn: tsl.Fn((x) => x.mul(2)) },
 *   { inputs: ["vec3"], fn: tsl.Fn((c) => c.mul(1.5)) }
 * ]);
 * material.node({ colorNode: brighten(tsl.vec3(0.2, 0.3, 0.4)), roughnessNode: brighten(tsl.float(0.2)) });
 */
function overloadingFn(overloads: readonly (TslOverload | ((...args: TslInput[]) => TslNode))[]): (...args: TslInput[]) => TslNode {
  if (!Array.isArray(overloads) || overloads.length === 0) return tslError("invalid-tsl-graph", "overloadingFn() needs at least one overload");
  return (...args: TslInput[]): TslNode => {
    const nodes = args.map((arg) => toNode(arg));
    for (const overload of overloads) {
      if (typeof overload === "function") {
        try { return overload(...nodes); }
        catch (error) { if ((error as { code?: string }).code !== "tsl-type-mismatch") throw error; }
        continue;
      }
      if (overload.inputs.length === nodes.length && overload.inputs.every((type: TslType, index: number) => nodes[index]!.type === type)) return overload.fn(...nodes);
    }
    return tslError("tsl-type-mismatch", `overloadingFn(): no overload accepts (${nodes.map((node) => node.type).join(", ")})`);
  };
}

/** Nested contexts inherit properties. Rebinding an inherited key shadows it only in that context. */
interface GraphContext {
  property(name: string, input?: TslInput): TslNode;
  share(name: string, build: () => TslInput): TslNode;
  invalidate(): void;
  child(): GraphContext;
}

function context(parent?: { property(name: string): TslNode; revision(): number }): GraphContext {
  const bindings = new Map<string, TslNode>();
  const shared = new Map<string, TslNode>();
  let version = 0, inherited = parent?.revision();
  function invalidate() { shared.clear(); version++; }
  function revision(): number {
    const current = parent?.revision();
    if (current !== inherited) {
      invalidate();
      inherited = current;
    }
    return version;
  }
  function property(name: string, input?: TslInput): TslNode {
    checkName(name);
    if (input === undefined) return bindings.get(name) ?? parent?.property(name) ?? invalid(`Unknown graph property ${name}`);
    const node = toNode(input);
    const existing = bindings.get(name);
    if (existing && existing.type !== node.type) return tslError("tsl-type-mismatch", `Cannot change the type of ${name}`);
    if (node !== existing) {
      bindings.set(name, node);
      invalidate();
    }
    return node;
  }
  function share(name: string, build: () => TslInput): TslNode {
    checkName(name);
    revision();
    const existing = shared.get(name);
    if (existing) return existing;
    const node = toNode(build());
    shared.set(name, node);
    return node;
  }
  return { property, share, invalidate, child: () => context({ property, revision }) };
}

/** A rectangular matrix is stored as column expressions in both dialects. */
function rectangular<C extends 2 | 3 | 4, R extends 2 | 3 | 4>(width: C, height: R) {
  return (...values: TslInput[]) => {
    const columns: TslNode[] = [];
    const nodes = values.map(toNode);
    if (nodes.length === width && nodes.every(n => n.type === `vec${height}`)) {
      columns.push(...nodes);
    } else if (nodes.length === width * height && nodes.every(n => n.type === "float" || n.type === "int")) {
      for (let i = 0; i < width; ++i) columns.push(construct(`vec${height}`, nodes.slice(i * height, (i + 1) * height)));
    } else return tslError("tsl-type-mismatch", `mat${width}x${height} takes ${width} vec${height} columns or ${width * height} scalars`);
    return Object.freeze({
      width, height, columns: Object.freeze(columns),
      mul(vector: TslInput): TslNode {
        const v = toNode(vector);
        if (v.type !== `vec${width}`) return tslError("tsl-type-mismatch", `Expected vec${width} matrix operand`);
        return columns.map((c, i) => c.mul(swizzle(v, "xyzw"[i]!))).reduce((a, b) => a.add(b));
      }
    });
  };
}

/** An explicitly stepped clock. Pass uniforms to evaluate(), or a handle's setUniform to step(). */
function frameContext(prefix = "tslFrame") {
  checkName(prefix);
  const frameId = new TslNode("int", { k: "uniform", name: prefix + "Id", specType: "i32", value: 0 });
  const deltaTime = new TslNode("float", { k: "uniform", name: prefix + "Delta", specType: "f32", value: 0 });
  const time = new TslNode("float", { k: "uniform", name: prefix + "Time", specType: "f32", value: 0 });
  const uniforms = new Map([[frameId, 0], [deltaTime, 0], [time, 0]]);
  function step(seconds: number, setUniform?: (name: string, value: number) => void,
    active?: readonly { readonly name: string }[]) {
    if (!Number.isFinite(seconds) || seconds < 0) invalid("Frame delta must be finite and nonnegative");
    uniforms.set(frameId, uniforms.get(frameId)! + 1);
    uniforms.set(deltaTime, seconds);
    uniforms.set(time, uniforms.get(time)! + seconds);
    for (const [node, value] of uniforms) {
      if (node.data.k !== "uniform") continue;
      const name = node.data.name!;
      if (!active || active.some(binding => binding.name === name)) setUniform?.(name, value);
    }
  }
  return { frameId, deltaTime, time, uniforms, step };
}

/** One sampler shared across the three projections. Squared normal components blend continuously at seams. */
function triplanarTexture(handle: unknown, scale: TslInput = 1,
  position: TslInput = new TslNode("vec3", { k: "builtin", name: "positionWorld" }),
  normal: TslInput = new TslNode("vec3", { k: "builtin", name: "normalWorld" })) {
  const p = toNode(position), n = toNode(normal);
  if (p.type !== "vec3" || n.type !== "vec3" || toNode(scale).type !== "float") {
    return tslError("tsl-type-mismatch", "Triplanar projection needs scalar scale and vec3 position and normal");
  }
  const coords = p.mul(scale);
  const weights = n.mul(n).div(op("max", op("dot", n, n), 1e-10));
  const sampler = new TslNode("sampler2D", { k: "uniform", value: handle, specType: "texture2d" });
  return ["yz", "zx", "xy"].map((axes, i) =>
    new TslNode("vec4", { k: "texture", sampler, uv: swizzle(coords, axes) }).mul(swizzle(weights, "xyz"[i]!))
  ).reduce((a, b) => a.add(b));
}

/** Evaluate `callNode` for its side effects (statements inside `Fn`), then yield `outputNode`. */
function bypass(outputNode: TslInput, callNode: TslInput): TslNode {
  const out = toNode(outputNode);
  const side = toNode(callNode);
  if (isRecordingBlock()) {
    side.toVar();
    return out;
  }
  return Fn(() => {
    side.toVar();
    return out;
  })();
}

const nodeCache = new Map<string, TslNode>();
/** Memoize a node expression so both emitters evaluate it once (sharing a single temporary). */
function cache(input: TslInput | (() => TslInput), key?: string): TslNode {
  if (key !== undefined) {
    const existing = nodeCache.get(key);
    if (existing) return existing;
    const built = toNode(typeof input === "function" ? input() : input);
    nodeCache.set(key, built);
    return built;
  }
  return toNode(typeof input === "function" ? input() : input);
}

/** Evaluate a sub-graph inside an isolated inline `Fn` scope so local variables cannot leak. */
function isolate(input: TslInput | (() => TslInput)): TslNode {
  return Fn(() => toNode(typeof input === "function" ? input() : input))();
}

export interface TslMrtNode<T extends Fields = Fields> {
  readonly kind: "mrt";
  readonly outputs: Nodes<T>;
  readonly outputNode: TslNode;
  get(name: string): TslNode;
  merge<U extends Fields>(other: TslMrtNode<U> | U): TslMrtNode<T & U>;
}

/** Multiple render target output descriptor (`mrt({ output: color, normal: normalView })`). */
function mrt<T extends Fields>(outputs: T): TslMrtNode<T> {
  const entries = Object.entries(outputs);
  if (entries.length === 0) invalid("mrt() requires at least one named output");
  const normalized: Record<string, TslNode> = {};
  for (const [key, val] of entries) {
    checkName(key);
    const node = toNode(val);
    if (node.type !== "float" && node.type !== "vec2" && node.type !== "vec3" && node.type !== "vec4") {
      tslError("tsl-type-mismatch", `mrt() output "${key}" must be float or vec2..4 (got ${node.type})`);
    }
    normalized[key] = node;
  }
  const frozenOutputs = Object.freeze(normalized) as Nodes<T>;
  const primary = normalized.output ?? normalized[entries[0]![0]]!;
  return Object.freeze({
    kind: "mrt" as const,
    outputs: frozenOutputs,
    outputNode: primary,
    get(name: string): TslNode {
      const hit = (frozenOutputs as Record<string, TslNode>)[name];
      if (!hit) invalid(`Unknown mrt output "${name}"`);
      return hit;
    },
    merge<U extends Fields>(other: TslMrtNode<U> | U): TslMrtNode<T & U> {
      const extra = (other && typeof other === "object" && "kind" in other && other.kind === "mrt")
        ? (other as TslMrtNode<U>).outputs
        : (other as U);
      return mrt({ ...frozenOutputs, ...extra } as T & U);
    }
  });
}

export interface TslOutputStructNode {
  readonly kind: "outputStruct";
  readonly members: readonly TslNode[];
  get(index: number): TslNode;
}

/** Ordered multi-output struct descriptor (`outputStruct(color, normal, roughness)`). */
function outputStruct(...members: readonly TslInput[]): TslOutputStructNode {
  if (members.length === 0) invalid("outputStruct() requires at least one member");
  const nodes = Object.freeze(members.map((m) => toNode(m)));
  return Object.freeze({
    kind: "outputStruct" as const,
    members: nodes,
    get(index: number): TslNode {
      const hit = nodes[index];
      if (!hit) invalid(`outputStruct index ${index} out of range (0..${nodes.length - 1})`);
      return hit;
    }
  });
}

function defaultZeroFor(type: Exclude<TslType, "sampler2D">): TslNode {
  if (type === "int") return constNode("int", [0]);
  if (type === "uint") return constNode("uint", [0]);
  if (type === "bool") return constNode("bool", [0]);
  if (type === "float") return constNode("float", [0]);
  if (type.startsWith("vec") || type.startsWith("ivec") || type.startsWith("uvec") || type.startsWith("bvec")) {
    const count = Number(type[type.length - 1]);
    return constNode(type, Array(count).fill(0));
  }
  const n = Number(type[3]);
  return constNode(type, Array(n * n).fill(0));
}

/** Mutable shader variable property of the given type (or initialized from a node inside `Fn`). */
function property(type: Exclude<TslType, "sampler2D">, name?: string): TslNode {
  if (name !== undefined) checkName(name);
  const zero = defaultZeroFor(type);
  return isRecordingBlock() ? zero.toVar() : zero;
}

/** Vertex-to-fragment varying property carrying `type`. */
function varyingProperty(type: "float" | "vec2" | "vec3" | "vec4", name?: string): TslNode {
  if (name !== undefined) checkName(name);
  return varyingNode(defaultZeroFor(type));
}

/** Declare a mutable variable inside `Fn` (Three.js r187 `Var(value)`). */
function Var(value: TslInput): TslNode {
  return toNode(value).toVar();
}

/** Constant node helper (Three.js r187 `Const(value)`). */
function Const(value: TslInput): TslNode {
  return toNode(value);
}

export const TSL_FLOW_CORE_NAMES = [
  "context", "struct", "defineFunction", "frameContext", "triplanarTexture",
  "mat2x3", "mat2x4", "mat3x2", "mat3x4", "mat4x2", "mat4x3"
] as const;

export const TSL_FLOW_EXTRA_NAMES = [
  "bypass", "cache", "isolate", "mrt", "outputStruct",
  "Break", "Continue", "Discard", "Return",
  "property", "varyingProperty", "Var", "Const"
] as const;

export const tslFlow = {
  context: (): GraphContext => context(), struct, defineFunction, frameContext, triplanarTexture,
  mat2x3: rectangular(2, 3), mat2x4: rectangular(2, 4), mat3x2: rectangular(3, 2),
  mat3x4: rectangular(3, 4), mat4x2: rectangular(4, 2), mat4x3: rectangular(4, 3),
  bypass, cache, isolate, mrt, outputStruct,
  Break, Continue, Discard, Return,
  property, varyingProperty, Var, Const, overloadingFn
};
