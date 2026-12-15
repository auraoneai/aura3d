import { ShaderGraphError } from "@aura3d/rendering/shader-graph";
import type { Texture } from "@aura3d/rendering";
import { canonicalGraphData, migrateTslShaderGraph, shaderGraphMaterial, type LegacyShaderGraphMigration } from "./shaderGraph.js";
import { TslNode, construct, dimOf, op, swizzle, toNode, type TslOpName } from "./tsl/ir.js";
import type { AuraMaterialSpec } from "./types.js";

export interface LinkedNode {
  readonly uuid: string;
  readonly type: "ConstNode" | "UniformNode" | "OperatorNode" | "MathNode" | "SplitNode" | "JoinNode" | "TextureNode" | "UVNode";
  readonly value?: number | boolean | string | readonly number[];
  readonly nodeType?: string | null;
  readonly op?: string;
  readonly method?: string;
  readonly components?: string;
  readonly index?: number;
  readonly inputNodes?: Readonly<Record<string, string | readonly string[]>>;
}
export interface LinkedMaterial {
  readonly uuid: string;
  readonly type: "NodeMaterial" | "MeshBasicNodeMaterial" | "MeshStandardNodeMaterial";
  readonly inputNodes: Readonly<Record<string, string>>;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly alphaTest?: number;
  readonly transparent?: boolean;
}
export interface LinkedObject {
  readonly uuid: string;
  readonly material?: string;
  readonly children?: readonly LinkedObject[];
}
export interface NodeObjectDocument {
  readonly nodes: readonly LinkedNode[];
  readonly materials: readonly LinkedMaterial[];
  readonly object: LinkedObject;
}
export interface NodeObjectHooks {
  /** Borrow a texture by its serialized UUID. Called once per distinct texture. */
  readonly resolveTexture?: (uuid: string) => Texture;
  readonly onFrame?: (frame: number) => void;
  readonly onView?: (frame: number, view: string) => void;
  readonly onObject?: (frame: number, view: string, object: LinkedObject, material: AuraMaterialSpec) => void;
}

const operators = new Map<string, TslOpName>([
  ["+", "add"], ["-", "sub"], ["*", "mul"], ["/", "div"], ["%", "mod"],
  ["<", "lessThan"], [">", "greaterThan"], ["==", "equal"]
]);
const math = new Set<TslOpName>([
  "min", "max", "pow", "dot", "cross", "distance", "step", "mod", "sin", "cos", "tan", "abs",
  "sign", "sqrt", "exp", "log", "fract", "floor", "ceil", "saturate", "oneMinus", "negate",
  "normalize", "length", "mix", "smoothstep", "clamp", "dFdx", "dFdy"
]);
const channels = new Set(["colorNode", "normalNode", "roughnessNode", "metalnessNode", "emissiveNode", "opacityNode", "positionNode"]);

function fail(code: string, id: string, reason: string): never {
  throw new ShaderGraphError([{ code, nodeId: id, message: id + ": " + reason }]);
}

/** Link the supported data-only TSL node records before constructing any material.
 * The object tree retains its original mesh/geometry fields for the scene importer.
 */
export function importNodeObjects(input: NodeObjectDocument | string, hooks: NodeObjectHooks = {}) {
  let doc: NodeObjectDocument;
  try { doc = JSON.parse(typeof input === "string" ? input : canonicalGraphData(input)); }
  catch (error) {
    if (error instanceof ShaderGraphError) throw error;
    return fail("invalid-serialization", "$", "invalid node JSON");
  }
  if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.materials) || !doc.object) {
    return fail("invalid-serialization", "$", "expected nodes, materials and object");
  }
  const { materials: records }: NodeObjectDocument = doc;
  const ids = new Set<string>();
  function claim(record: { readonly uuid: string }): void {
    if (typeof record?.uuid !== "string" || !record.uuid.trim()) fail("invalid-id", "$", "missing uuid");
    if (ids.has(record.uuid)) fail("duplicate-id", record.uuid, "duplicate uuid");
    ids.add(record.uuid);
  }
  const source = new Map<string, LinkedNode>();
  for (const node of doc.nodes) { claim(node); source.set(node.uuid, node); }
  const nodes = new Map<string, TslNode>();
  const active = new Set<string>();
  const samplers = new Map<string, TslNode>();

  function link(id: string): TslNode {
    const cached = nodes.get(id);
    if (cached) return cached;
    const node = source.get(id);
    if (!node) return fail("missing-reference", id, "unknown node");
    if (active.has(id)) return fail("cycle", id, [...active, id].join(" -> "));
    if (active.size >= 512) return fail("graph-depth", id, "node depth exceeds 512");
    active.add(id);
    const refs = node.inputNodes ?? {};
    const allowed = (...names: string[]) => {
      for (const name of Object.keys(refs)) {
        if (!names.includes(name)) fail("unsupported-op", id, node.type + "." + name);
      }
    };
    const arg = (key: string) => {
      const ref = refs[key];
      if (typeof ref !== "string") return fail("missing-reference", id, "expected " + key);
      return link(ref);
    };
    let value: TslNode;
    switch (node.type) {
      case "ConstNode":
      case "UniformNode": {
        allowed();
        if (node.value === undefined) return fail("invalid-value", id, "missing value");
        const literal = toNode(node.value);
        if (node.nodeType && (node.nodeType === "color" ? "vec3" : node.nodeType) !== literal.type) {
          return fail("invalid-value", id, "expected " + node.nodeType);
        }
        value = node.type === "ConstNode" ? literal : new TslNode(literal.type, {
          k: "uniform", specType: typeof node.value === "string" ? "color3" : literal.type, value: node.value
        });
        break;
      }
      case "OperatorNode":
      case "MathNode": {
        const name = node.type === "OperatorNode" ? operators.get(node.op ?? "") : node.method as TslOpName;
        if (!name || (node.type === "MathNode" && !math.has(name))) {
          return fail("unsupported-op", id, String(node.method ?? node.op));
        }
        allowed("aNode", "bNode", "cNode");
        const args = [arg("aNode")];
        if ("bNode" in refs) args.push(arg("bNode"));
        if ("cNode" in refs) args.push(arg("cNode"));
        value = op(name, ...args);
        break;
      }
      case "SplitNode":
        allowed("node");
        value = swizzle(arg("node"), node.components ?? "");
        break;
      case "JoinNode": {
        allowed("nodes");
        if (!Array.isArray(refs.nodes)) return fail("missing-reference", id, "expected nodes");
        const args = refs.nodes.map(link);
        const type = node.nodeType ?? "vec" + args.reduce((sum, n) => sum + dimOf(n.type), 0);
        if (type !== "vec2" && type !== "vec3" && type !== "vec4") return fail("unsupported-op", id, type);
        value = construct(type, args);
        break;
      }
      case "UVNode":
        allowed();
        if (node.index !== undefined && node.index !== 0 && node.index !== 1 && node.index !== 2) return fail("unsupported-op", id, "UV set " + node.index);
        value = new TslNode("vec2", { k: "builtin", name: node.index === 2 ? "uv2" : node.index ? "uv1" : "uv" });
        break;
      case "TextureNode": {
        allowed("uvNode");
        if (typeof node.value !== "string" || !node.value) return fail("missing-reference", id, "missing texture uuid");
        let sampler = samplers.get(node.value);
        if (!sampler) {
          sampler = new TslNode("sampler2D", { k: "uniform", specType: "texture2d", value: node.value });
          samplers.set(node.value, sampler);
        }
        const uv = "uvNode" in refs ? arg("uvNode") : new TslNode("vec2", { k: "builtin", name: "uv" });
        value = new TslNode("vec4", { k: "texture", sampler, uv });
        break;
      }
      default: return fail("unsupported-op", id, node.type);
    }
    active.delete(id);
    nodes.set(id, value);
    return value;
  }
  for (const id of source.keys()) link(id);

  const keys = new Map<string, string>();
  const byOutputs = new Map<string, LegacyShaderGraphMigration>();
  for (const material of records) {
    claim(material);
    if (!["NodeMaterial", "MeshBasicNodeMaterial", "MeshStandardNodeMaterial"].includes(material.type)) {
      return fail("unsupported-op", material.uuid, material.type);
    }
    if (material.transparent !== undefined && typeof material.transparent !== "boolean") {
      return fail("invalid-value", material.uuid, "expected boolean transparency");
    }
    const outputs: Record<string, TslNode> = {};
    for (const [name, id] of Object.entries(material.inputNodes ?? {})) {
      if (!channels.has(name)) return fail("unsupported-op", material.uuid, name);
      if (typeof id !== "string") return fail("missing-reference", material.uuid, "expected uuid for " + name);
      outputs[name] = link(id);
    }
    const standard = material.type === "MeshStandardNodeMaterial";
    if (standard) {
      outputs.roughnessNode ??= toNode(material.roughness ?? 1);
      outputs.metalnessNode ??= toNode(material.metalness ?? 0);
    }
    const key = canonicalGraphData([material.inputNodes ?? {}, material.alphaTest ?? null, standard,
      material.roughness ?? null, material.metalness ?? null]);
    let migration = byOutputs.get(key);
    if (!migration) {
      migration = migrateTslShaderGraph({ ...outputs, alphaTest: material.alphaTest });
      byOutputs.set(key, migration);
    }
    keys.set(material.uuid, key);
  }

  const meshes: LinkedObject[] = [];
  function visit(object: LinkedObject): void {
    claim(object);
    if (object.material !== undefined) {
      if (!keys.has(object.material)) fail("missing-reference", object.uuid, "unknown material " + object.material);
      meshes.push(object);
    }
    if (object.children !== undefined && !Array.isArray(object.children)) fail("invalid-serialization", object.uuid, "expected children array");
    object.children?.forEach(visit);
  }
  visit(doc.object);

  const textures = new Map<string, Texture>();
  for (const [key, migration] of byOutputs) {
    const uniforms = { ...migration.uniforms };
    for (const resource of migration.graph.resources ?? []) {
      if (resource.kind !== "texture2d") continue;
      const id = uniforms[resource.name] as string;
      if (!textures.has(id)) {
        const texture = hooks.resolveTexture?.(id);
        if (!texture) return fail("missing-reference", id, "unresolved texture");
        textures.set(id, texture);
      }
      uniforms[resource.name] = textures.get(id);
    }
    byOutputs.set(key, { graph: migration.graph, uniforms });
  }
  const graphs = new Map<string, LegacyShaderGraphMigration>();
  const materials = new Map<string, AuraMaterialSpec>();
  for (const material of records) {
    const migration = byOutputs.get(keys.get(material.uuid)!)!;
    graphs.set(material.uuid, migration);
    materials.set(material.uuid, shaderGraphMaterial({ ...migration, transparent: material.transparent }));
  }
  const objects = meshes.map(object => ({ object, material: materials.get(object.material!)!, graph: graphs.get(object.material!)!.graph }));

  let lastFrame: number | undefined;
  const views = new Set<string>();
  function update(frame: number, view: string): void {
    if (lastFrame !== frame) {
      lastFrame = frame;
      views.clear();
      hooks.onFrame?.(frame);
    }
    if (views.has(view)) return;
    views.add(view);
    hooks.onView?.(frame, view);
    for (const entry of objects) hooks.onObject?.(frame, view, entry.object, entry.material);
  }

  return { root: doc.object, objects, materials, graphs, textures, update };
}
