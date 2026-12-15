import {
  ARITY, TSL_BUILTIN_TYPES, TslNode, constNode, construct, op, parseHexColor, swizzle, toNode, tslError,
  type TslBuiltinName, type TslInput, type TslOpName
} from "./ir.js";

// Operation ids are portable names, not proof that a call was built by a registry.
const registeredCalls = new WeakMap<TslNode, Factory>();

export function assertRegisteredCall(node: TslNode): void {
  const d = node.data;
  if (d.k === "call" && d.operationId !== undefined && !registeredCalls.has(node)) {
    invalid(`Unregistered operation: ${d.operationId}`);
  }
}

const specs = { float: "f32", int: "i32", bool: "bool", vec2: "vec2", vec3: "vec3", vec4: "vec4" } as const;
type ValueType = keyof typeof specs;
type Tuple<T extends readonly ValueType[], V> = { -readonly [I in keyof T]: V };
type Factory = (...args: TslInput[]) => TslNode;
const invalid = (reason: string): never => tslError("invalid-tsl-graph", reason);
const isType = (type: unknown): type is ValueType => typeof type === "string" && Object.hasOwn(specs, type);

/**
 * An isolated registry for pure, versioned graph operations. Build once in TSL so the GLSL and
 * WGSL emitters and the CPU interpreter share the same implementation. Register the same IDs in
 * the receiving registry before loading JSON. Only IDs and inputs travel, never executable code.
 */
export function createOperationRegistry() {
  const factories = new Map<string, Factory>();

  function register<const T extends readonly ValueType[]>(definition: {
    readonly id: string;
    readonly inputs: T;
    readonly output: ValueType;
    readonly build: (...args: Tuple<T, TslNode>) => TslNode;
  }): (...inputs: Tuple<T, TslInput>) => TslNode {
    const { id, inputs, output, build } = definition;
    if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9._:@/-]{0,127}$/.test(id)) invalid("Invalid operation ID");
    if (factories.has(id)) invalid(`Duplicate operation ID: ${id}`);
    if (!Array.isArray(inputs) || !inputs.every(isType) || !isType(output) || typeof build !== "function") invalid(`Invalid signature for ${id}`);
    const types = [...inputs];
    const factory: Factory = (...values) => {
      const args = values.map(toNode);
      if (types.length !== args.length || types.some((type, i) => args[i]?.type !== type)) {
        return tslError("tsl-type-mismatch", `${id} requires (${types.join(", ")})`);
      }
      const result = build(...args as Tuple<T, TslNode>);
      if (!(result instanceof TslNode) || result.type !== output) return tslError("tsl-type-mismatch", `${id} must return ${output}`);
      const call = new TslNode(output, Object.freeze({ k: "call" as const, operationId: id, args: Object.freeze(args), block: [], result }));
      registeredCalls.set(call, factory);
      return call;
    };
    factories.set(id, factory);
    return factory;
  }

  /** Pure scalar/vector expression DAG, in dependency order. Runtime resource handles are not portable. */
  function serialize(root: TslNode): string {
    const refs = new Map<TslNode, number>();
    const nodes: unknown[][] = [];
    function visit(node: TslNode): number {
      const known = refs.get(node);
      if (known !== undefined) return known;
      const d = node.data;
      let entry: unknown[];
      switch (d.k) {
        case "const": entry = [d.k, d.value]; break;
        case "uniform":
          entry = [d.k, d.name ?? null, d.specType, ArrayBuffer.isView(d.value) ? Array.from(d.value as unknown as ArrayLike<number>) : d.value];
          break;
        case "builtin": entry = [d.k, d.name]; break;
        case "op": entry = [d.k, d.op, d.args.map(visit)]; break;
        case "construct": entry = [d.k, d.args.map(visit)]; break;
        case "swizzle": entry = [d.k, d.comps, visit(d.src)]; break;
        case "call":
          if (!d.operationId || !factories.has(d.operationId) || registeredCalls.get(node) !== factories.get(d.operationId)) return invalid("Unregistered operation");
          entry = [d.k, d.operationId, d.args.map(visit)];
          break;
        default: return invalid(`Cannot serialize ${d.k}`);
      }
      if (!isType(node.type)) return invalid(`Cannot serialize ${node.type}`);
      const index = nodes.push([node.type, ...entry]) - 1;
      refs.set(node, index);
      return index;
    }
    visit(root);
    return JSON.stringify({ version: 1, nodes });
  }

  function deserialize(json: string): TslNode {
    let graph: unknown;
    try { graph = JSON.parse(json); } catch { return invalid("Invalid TSL JSON"); }
    if (!graph || typeof graph !== "object" || !("version" in graph) || graph.version !== 1 ||
        !("nodes" in graph) || !Array.isArray(graph.nodes) || !graph.nodes.length) return invalid("Invalid TSL graph version or nodes");
    const nodes: TslNode[] = [];
    const ref = (index: unknown): TslNode => typeof index === "number" && Number.isInteger(index) && nodes[index] || invalid("Invalid graph reference");
    const refs = (indices: unknown): TslNode[] => Array.isArray(indices) ? indices.map(ref) : invalid("Missing graph arguments");
    for (const row of graph.nodes as unknown[]) {
      if (!Array.isArray(row)) return invalid("Invalid graph entry");
      const [type, kind, key, args, value] = row as unknown[];
      if (!isType(type)) return invalid("Invalid value type");
      let node: TslNode;
      if (kind === "const" && Array.isArray(key)) node = constNode(type, key);
      else if (kind === "builtin" && typeof key === "string" && Object.hasOwn(TSL_BUILTIN_TYPES, key)) {
        const name = key as TslBuiltinName;
        node = new TslNode(TSL_BUILTIN_TYPES[name], { k: "builtin", name });
      } else if (kind === "uniform" && (key === null || typeof key === "string" && /^[A-Za-z_]\w*$/.test(key))) {
        if (args === "color3" && type === "vec3" && typeof value === "string") parseHexColor(value);
        else {
          if (args !== specs[type] && !(args === "color3" && type === "vec3")) return invalid("Invalid uniform type");
          if (type === "bool") {
            if (typeof value !== "boolean") return invalid("Invalid boolean uniform");
          } else if (type === "float" || type === "int") {
            if (!Number.isFinite(value) || type === "int" && !Number.isInteger(value)) return invalid("Invalid numeric uniform");
          } else if (Array.isArray(value)) constNode(type, value);
          else return invalid("Invalid vector uniform");
        }
        node = new TslNode(type, { k: "uniform", ...(key === null ? {} : { name: key }), value, specType: args === "color3" ? args : specs[type] });
      } else if (kind === "construct" && (type === "vec2" || type === "vec3" || type === "vec4")) node = construct(type, refs(key));
      else if (kind === "swizzle" && typeof key === "string") node = swizzle(ref(args), key);
      else if (kind === "op" && typeof key === "string" && Object.hasOwn(ARITY, key)) node = op(key as TslOpName, ...refs(args));
      else if (kind === "call" && typeof key === "string") {
        const factory = factories.get(key);
        if (!factory) return invalid(`Unregistered operation: ${key}`);
        node = factory(...refs(args));
      } else return invalid("Unsupported TSL entry");
      if (node.type !== type) return invalid(`Incorrect result type for ${kind}`);
      nodes.push(node);
    }
    return nodes[nodes.length - 1]!;
  }

  return { register, serialize, deserialize };
}
