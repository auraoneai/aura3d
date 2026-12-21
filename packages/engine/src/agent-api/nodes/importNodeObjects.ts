import { graphFailure, isGraphFailure } from "../materials/graphAdapter.js";
import type { Texture } from "@aura3d/rendering";
import { canonicalGraphData, migrateTslShaderGraph, shaderGraphMaterial, type LegacyShaderGraphMigration } from "./shaderGraph.js";
import { TslNode, construct, dimOf, op, swizzle, toNode, type TslBuiltinName, type TslOpName, type TslType } from "./tsl/ir.js";
import type { TslMaterialNodeOptions } from "./tsl/emit.js";
import type { AuraMaterialSpec } from "./types.js";

export type LinkedNodeType =
  | "ConstNode"
  | "UniformNode"
  | "ColorNode"
  | "OperatorNode"
  | "MathNode"
  | "SplitNode"
  | "JoinNode"
  | "ConvertNode"
  | "TextureNode"
  | "UVNode"
  | "AttributeNode"
  | "PositionNode"
  | "NormalNode"
  | "CameraNode"
  | "TimerNode"
  | "TimeNode"
  | "CondNode"
  | "VarNode"
  | "TempNode"
  | "PropertyNode"
  | "BypassNode"
  | "CacheNode"
  | "InstanceIndexNode"
  | "DepthNode";

export interface LinkedNode {
  readonly uuid: string;
  readonly type: LinkedNodeType | string;
  readonly value?: number | boolean | string | readonly number[];
  readonly nodeType?: string | null;
  readonly convertTo?: string;
  readonly op?: string;
  readonly method?: string;
  readonly components?: string;
  readonly index?: number;
  readonly scope?: string;
  readonly attributeName?: string;
  readonly name?: string;
  readonly inputNodes?: Readonly<Record<string, string | readonly string[]>>;
}

export type LinkedMaterialType =
  | "NodeMaterial"
  | "MeshBasicNodeMaterial"
  | "MeshStandardNodeMaterial"
  | "MeshPhysicalNodeMaterial"
  | "MeshLambertNodeMaterial"
  | "MeshPhongNodeMaterial"
  | "MeshToonNodeMaterial"
  | "MeshMatcapNodeMaterial"
  | "MeshNormalNodeMaterial"
  | "ShadowNodeMaterial";

export interface LinkedMaterial {
  readonly uuid: string;
  readonly type: LinkedMaterialType | string;
  readonly inputNodes: Readonly<Record<string, string>>;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly transmission?: number;
  readonly ior?: number;
  readonly thickness?: number;
  readonly sheen?: number;
  readonly sheenRoughness?: number;
  readonly iridescence?: number;
  readonly iridescenceIOR?: number;
  readonly anisotropy?: number;
  readonly specularIntensity?: number;
  readonly shininess?: number;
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

export interface NodeObjectLoadOptions extends NodeObjectHooks {
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
  readonly credentials?: RequestCredentials;
  readonly fetchImpl?: typeof fetch;
}

const operators = new Map<string, TslOpName>([
  ["+", "add"], ["-", "sub"], ["*", "mul"], ["/", "div"], ["%", "mod"],
  ["<", "lessThan"], [">", "greaterThan"], ["==", "equal"],
  ["<=", "lessThanEqual"], [">=", "greaterThanEqual"], ["!=", "notEqual"],
  ["&&", "and"], ["||", "or"]
]);

const directMath = new Set<TslOpName>([
  "min", "max", "pow", "dot", "cross", "distance", "step", "mod", "sin", "cos", "tan",
  "asin", "acos", "atan", "atan2", "sinh", "cosh", "tanh", "abs", "sign", "sqrt",
  "inverseSqrt", "exp", "exp2", "log", "log2", "fract", "floor", "ceil", "round", "trunc",
  "saturate", "oneMinus", "negate", "normalize", "length", "mix", "smoothstep", "clamp",
  "reflect", "refract", "radians", "degrees", "dFdx", "dFdy", "fwidth", "faceForward", "hash"
]);

const SUPPORTED_MATERIALS = new Set<LinkedMaterialType>([
  "NodeMaterial",
  "MeshBasicNodeMaterial",
  "MeshStandardNodeMaterial",
  "MeshPhysicalNodeMaterial",
  "MeshLambertNodeMaterial",
  "MeshPhongNodeMaterial",
  "MeshToonNodeMaterial",
  "MeshMatcapNodeMaterial",
  "MeshNormalNodeMaterial",
  "ShadowNodeMaterial"
]);

const channels = new Set<string>([
  "colorNode", "normalNode", "roughnessNode", "metalnessNode", "emissiveNode", "opacityNode", "positionNode",
  "specularNode", "shininessNode", "rampNode", "thicknessNode", "distortionNode", "scaleNode", "powerNode",
  "attenuationNode", "scatteringColorNode", "clearcoatNode", "clearcoatRoughnessNode", "clearcoatNormalNode",
  "transmissionNode", "iorNode", "sheenNode", "sheenColorNode", "sheenRoughnessNode",
  "iridescenceNode", "iridescenceIORNode", "iridescenceThicknessNode", "dispersionNode",
  "anisotropyNode", "anisotropyTangentNode", "anisotropyRotationNode",
  "specularIntensityNode", "specularColorNode", "diffuseTransmissionNode", "diffuseTransmissionColorNode",
  "attenuationColorNode", "attenuationDistanceNode", "pointSizeNode", "spriteRotationNode", "shadowVisibilityNode",
  "aoNode", "envNode", "lightsNode", "shadowNode", "outputNode", "fragmentNode", "vertexNode", "depthNode", "backdropNode"
]);

function fail(code: string, id: string, reason: string): never {
  graphFailure({ code, nodeId: id, message: id + ": " + reason });
}

function toHexRgb(value: number): [number, number, number] {
  const srgb = (channel: number) => {
    const c = (channel & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [srgb(value >>> 16), srgb(value >>> 8), srgb(value)];
}

function convertNodeType(src: TslNode, targetType: string, id: string): TslNode {
  const normalized = targetType === "color" ? "vec3" : targetType === "f32" ? "float" : targetType === "i32" ? "int" : targetType;
  if (normalized === src.type) return src;
  if (normalized === "float") {
    if (src.type === "int" || src.type === "uint" || src.type === "bool") return op("toFloat", src);
    if (src.type === "vec2" || src.type === "vec3" || src.type === "vec4") return swizzle(src, "x");
  }
  if (normalized === "int") {
    if (src.type === "float" || src.type === "uint" || src.type === "bool") return op("toInt", src);
    return op("toInt", swizzle(src, "x"));
  }
  if (normalized === "vec2" || normalized === "vec3" || normalized === "vec4") {
    const targetDim = dimOf(normalized as TslType);
    const srcDim = dimOf(src.type);
    const scalarSrc = srcDim === 1 ? (src.type === "float" ? src : op("toFloat", src)) : undefined;
    if (scalarSrc) {
      return construct(normalized, Array.from({ length: targetDim }, () => scalarSrc));
    }
    if (srcDim > targetDim) {
      return swizzle(src, "xyzw".slice(0, targetDim));
    }
    const pad: TslNode[] = [src];
    for (let i = srcDim; i < targetDim; i++) pad.push(toNode(i === 3 ? 1 : 0));
    return construct(normalized, pad);
  }
  return fail("unsupported-op", id, "ConvertNode->" + targetType);
}

function lowerDerivedMath(method: string, args: readonly TslNode[], id: string): TslNode {
  if (method === "inversesqrt") return op("inverseSqrt", ...args);
  if (method === "reciprocal") {
    const a = args[0]!;
    return op("div", toNode(1), a);
  }
  if (method === "difference") {
    const [a, b] = args;
    if (!a || !b) return fail("missing-reference", id, "difference requires aNode and bNode");
    return op("abs", op("sub", a, b));
  }
  if (method === "lengthSq") {
    const a = args[0]!;
    return op("dot", a, a);
  }
  if (method === "lerp") return op("mix", ...args);
  return fail("unsupported-op", id, method);
}

/** Frame clock & per-node update tracker (Three.js `NodeFrame`). */
export class NodeFrame {
  frameId = 0;
  renderId = 0;
  time = 0;
  deltaTime = 0;
  private readonly nodeUpdateMap = new WeakMap<object, number>();
  private readonly nodeRenderMap = new WeakMap<object, number>();

  update(deltaSeconds = 0): this {
    this.frameId += 1;
    this.deltaTime = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    this.time += this.deltaTime;
    return this;
  }

  beginRender(): this {
    this.renderId += 1;
    return this;
  }

  updateNode(node: object, scope: "frame" | "render" = "frame", callback?: (frame: NodeFrame) => void): boolean {
    const map = scope === "frame" ? this.nodeUpdateMap : this.nodeRenderMap;
    const stamp = scope === "frame" ? this.frameId : this.renderId;
    if (map.get(node) === stamp) return false;
    map.set(node, stamp);
    callback?.(this);
    return true;
  }
}

/** Tracks material/object uniform & view revisions across frames (Three.js `NodeMaterialObserver`). */
export class NodeMaterialObserver {
  private readonly renderStates = new Map<string, { frame: number; revision: number }>();
  private revision = 0;

  markDirty(): void {
    this.revision += 1;
  }

  needsRefresh(viewKey: string, frame: number): boolean {
    const prev = this.renderStates.get(viewKey);
    if (prev && prev.frame === frame && prev.revision === this.revision) return false;
    this.renderStates.set(viewKey, { frame, revision: this.revision });
    return true;
  }

  reset(): void {
    this.renderStates.clear();
  }
}

/** Link the supported data-only TSL node records before constructing any material.
 * The object tree retains its original mesh/geometry fields for the scene importer.
 */
export function importNodeObjects(input: NodeObjectDocument | string, hooks: NodeObjectHooks = {}) {
  let doc: NodeObjectDocument;
  try { doc = JSON.parse(typeof input === "string" ? input : canonicalGraphData(input)); }
  catch (error) {
    if (isGraphFailure(error)) throw error;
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
        const normalizedVal = node.nodeType === "color" && typeof node.value === "number" ? toHexRgb(node.value) : node.value;
        const literal = toNode(normalizedVal);
        if (node.nodeType && (node.nodeType === "color" ? "vec3" : node.nodeType) !== literal.type) {
          return fail("invalid-value", id, "expected " + node.nodeType);
        }
        value = node.type === "ConstNode" ? literal : new TslNode(literal.type, {
          k: "uniform", specType: typeof normalizedVal === "string" || node.nodeType === "color" ? "color3" : literal.type, value: normalizedVal
        });
        break;
      }
      case "ColorNode": {
        allowed();
        if (node.value === undefined) return fail("invalid-value", id, "missing color value");
        const rgb = typeof node.value === "number" ? toHexRgb(node.value) : node.value;
        value = toNode(rgb);
        break;
      }
      case "OperatorNode":
      case "MathNode": {
        const rawName = node.type === "OperatorNode" ? operators.get(node.op ?? "") : node.method;
        const derivedMathNames = new Set(["inversesqrt", "reciprocal", "difference", "lengthSq", "lerp"]);
        if (!rawName || (node.type === "MathNode" && !directMath.has(rawName as TslOpName) && !derivedMathNames.has(rawName))) {
          return fail("unsupported-op", id, String(node.method ?? node.op));
        }
        allowed("aNode", "bNode", "cNode");
        const args = [arg("aNode")];
        if ("bNode" in refs) args.push(arg("bNode"));
        if ("cNode" in refs) args.push(arg("cNode"));
        if (node.type === "MathNode" && !directMath.has(rawName as TslOpName)) {
          value = lowerDerivedMath(rawName, args, id);
        } else {
          value = op(rawName as TslOpName, ...args);
        }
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
      case "ConvertNode": {
        allowed("node");
        const target = node.convertTo ?? node.nodeType;
        if (!target) return fail("invalid-value", id, "ConvertNode missing convertTo/nodeType");
        value = convertNodeType(arg("node"), target, id);
        break;
      }
      case "UVNode": {
        allowed();
        const idx = node.index ?? 0;
        if (idx !== 0 && idx !== 1 && idx !== 2 && idx !== 3) return fail("unsupported-op", id, "UV set " + idx);
        const uvName: TslBuiltinName = idx === 3 ? "uv3" : idx === 2 ? "uv2" : idx === 1 ? "uv1" : "uv";
        value = new TslNode("vec2", { k: "builtin", name: uvName });
        break;
      }
      case "AttributeNode": {
        allowed();
        const attr = node.attributeName ?? node.name ?? "";
        const map: Readonly<Record<string, readonly [TslType, TslBuiltinName]>> = {
          position: ["vec3", "positionLocal"],
          normal: ["vec3", "normalLocal"],
          uv: ["vec2", "uv"],
          uv0: ["vec2", "uv"],
          uv1: ["vec2", "uv1"],
          uv2: ["vec2", "uv2"],
          uv3: ["vec2", "uv3"]
        };
        const hit = map[attr];
        if (!hit) return fail("unsupported-op", id, "AttributeNode." + attr);
        value = new TslNode(hit[0], { k: "builtin", name: hit[1] });
        break;
      }
      case "PositionNode": {
        allowed();
        const scope = node.scope ?? "local";
        if (scope !== "local" && scope !== "world") return fail("unsupported-op", id, "PositionNode." + scope);
        value = new TslNode("vec3", { k: "builtin", name: scope === "world" ? "positionWorld" : "positionLocal" });
        break;
      }
      case "NormalNode": {
        allowed();
        const scope = node.scope ?? "local";
        if (scope !== "local" && scope !== "world") return fail("unsupported-op", id, "NormalNode." + scope);
        value = new TslNode("vec3", { k: "builtin", name: scope === "world" ? "normalWorld" : "normalLocal" });
        break;
      }
      case "CameraNode": {
        allowed();
        const scope = node.scope ?? "position";
        if (scope !== "position") return fail("unsupported-op", id, "CameraNode." + scope);
        value = new TslNode("vec3", { k: "builtin", name: "cameraPosition" });
        break;
      }
      case "TimerNode":
      case "TimeNode":
        allowed();
        value = new TslNode("float", { k: "builtin", name: "time" });
        break;
      case "InstanceIndexNode":
        allowed();
        value = new TslNode("float", { k: "builtin", name: "instanceIndex" });
        break;
      case "DepthNode":
        allowed();
        value = new TslNode("float", { k: "builtin", name: "depth" });
        break;
      case "CondNode": {
        allowed("condNode", "ifNode", "elseNode");
        value = op("select", arg("condNode"), arg("ifNode"), arg("elseNode"));
        break;
      }
      case "VarNode":
      case "TempNode":
      case "CacheNode":
        allowed("node");
        value = arg("node");
        break;
      case "BypassNode":
        allowed("outputNode", "callNode");
        if ("callNode" in refs) arg("callNode");
        value = arg("outputNode");
        break;
      case "PropertyNode": {
        allowed("node");
        if ("node" in refs) value = arg("node");
        else if (node.value !== undefined) value = toNode(node.value);
        else {
          const fallback: Readonly<Record<string, number | readonly number[]>> = {
            float: 0, vec2: [0, 0], vec3: [0, 0, 0], vec4: [0, 0, 0, 1], color: [0, 0, 0]
          };
          value = toNode(fallback[node.nodeType ?? "float"] ?? 0);
        }
        break;
      }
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
    if (!SUPPORTED_MATERIALS.has(material.type as LinkedMaterialType)) {
      return fail("unsupported-op", material.uuid, material.type);
    }
    if (material.transparent !== undefined && typeof material.transparent !== "boolean") {
      return fail("invalid-value", material.uuid, "expected boolean transparency");
    }
    const outputs: Record<string, unknown> = {};
    for (const [name, id] of Object.entries(material.inputNodes ?? {})) {
      if (!channels.has(name)) return fail("unsupported-op", material.uuid, name);
      if (typeof id !== "string") return fail("missing-reference", material.uuid, "expected uuid for " + name);
      outputs[name] = link(id);
    }
    let lightingModel: TslMaterialNodeOptions["lightingModel"];
    if (material.type === "MeshStandardNodeMaterial" || material.type === "MeshPhysicalNodeMaterial") {
      outputs.roughnessNode ??= toNode(material.roughness ?? 1);
      outputs.metalnessNode ??= toNode(material.metalness ?? 0);
      if (material.type === "MeshPhysicalNodeMaterial") {
        if (material.clearcoat !== undefined && outputs.clearcoatNode === undefined) outputs.clearcoatNode = toNode(material.clearcoat);
        if (material.clearcoatRoughness !== undefined && outputs.clearcoatRoughnessNode === undefined) outputs.clearcoatRoughnessNode = toNode(material.clearcoatRoughness);
        if (material.transmission !== undefined && outputs.transmissionNode === undefined) outputs.transmissionNode = toNode(material.transmission);
        if (material.ior !== undefined && outputs.iorNode === undefined) outputs.iorNode = toNode(material.ior);
        if (material.thickness !== undefined && outputs.thicknessNode === undefined) outputs.thicknessNode = toNode(material.thickness);
        if (material.sheen !== undefined && outputs.sheenNode === undefined) outputs.sheenNode = toNode(material.sheen);
        if (material.sheenRoughness !== undefined && outputs.sheenRoughnessNode === undefined) outputs.sheenRoughnessNode = toNode(material.sheenRoughness);
        if (material.iridescence !== undefined && outputs.iridescenceNode === undefined) outputs.iridescenceNode = toNode(material.iridescence);
        if (material.iridescenceIOR !== undefined && outputs.iridescenceIORNode === undefined) outputs.iridescenceIORNode = toNode(material.iridescenceIOR);
        if (material.anisotropy !== undefined && outputs.anisotropyNode === undefined) outputs.anisotropyNode = toNode(material.anisotropy);
        if (material.specularIntensity !== undefined && outputs.specularIntensityNode === undefined) outputs.specularIntensityNode = toNode(material.specularIntensity);
      }
    } else if (material.type === "MeshLambertNodeMaterial") {
      lightingModel = "lambert";
    } else if (material.type === "MeshPhongNodeMaterial") {
      lightingModel = "phong";
      if (material.shininess !== undefined && outputs.shininessNode === undefined) outputs.shininessNode = toNode(material.shininess);
    } else if (material.type === "MeshToonNodeMaterial") {
      lightingModel = "toon";
    } else if (material.type === "MeshMatcapNodeMaterial") {
      lightingModel = "basic";
    } else if (material.type === "MeshNormalNodeMaterial") {
      lightingModel = "basic";
      if (outputs.colorNode === undefined) {
        outputs.colorNode = op("add", op("mul", new TslNode("vec3", { k: "builtin", name: "normalWorld" }), toNode(0.5)), toNode(0.5));
      }
    } else if (material.type === "ShadowNodeMaterial") {
      outputs.shadowVisibilityNode ??= toNode(1);
    }
    const key = canonicalGraphData([
      material.type,
      material.inputNodes ?? {},
      material.alphaTest ?? null,
      lightingModel ?? null,
      material.roughness ?? null,
      material.metalness ?? null,
      material.clearcoat ?? null,
      material.clearcoatRoughness ?? null,
      material.transmission ?? null,
      material.ior ?? null,
      material.thickness ?? null,
      material.sheen ?? null,
      material.sheenRoughness ?? null,
      material.iridescence ?? null,
      material.iridescenceIOR ?? null,
      material.anisotropy ?? null,
      material.specularIntensity ?? null,
      material.shininess ?? null
    ]);
    let migration = byOutputs.get(key);
    if (!migration) {
      migration = migrateTslShaderGraph({
        ...(outputs as TslMaterialNodeOptions),
        ...(lightingModel !== undefined ? { lightingModel } : {}),
        ...(material.alphaTest !== undefined ? { alphaTest: material.alphaTest } : {})
      });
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
  const observer = new NodeMaterialObserver();
  function update(frame: number, view: string): void {
    if (lastFrame !== frame) {
      lastFrame = frame;
      views.clear();
      hooks.onFrame?.(frame);
    }
    if (views.has(view)) return;
    views.add(view);
    observer.needsRefresh(view, frame);
    hooks.onView?.(frame, view);
    for (const entry of objects) hooks.onObject?.(frame, view, entry.object, entry.material);
  }

  return { root: doc.object, objects, materials, graphs, textures, observer, update };
}

export type ImportedNodeObjects = ReturnType<typeof importNodeObjects>;

/** Fetch a serialized NodeObjectDocument JSON from a URL and link it through `importNodeObjects`. */
export async function loadNodeObjects(url: string, options: NodeObjectLoadOptions = {}): Promise<ImportedNodeObjects> {
  if (typeof url !== "string" || !url.trim()) return fail("invalid-serialization", "$", "expected non-empty URL");
  const fetcher = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetcher !== "function") return fail("invalid-serialization", "$", "fetch function missing");
  const response = await fetcher(url, {
    signal: options.signal,
    ...(options.headers ? { headers: options.headers } : {}),
    ...(options.credentials ? { credentials: options.credentials } : {})
  });
  if (!response.ok) return fail("invalid-serialization", "$", `HTTP ${response.status} loading node document`);
  const text = await response.text();
  return importNodeObjects(text, options);
}

/** Three.js-style loader facade for TSL node JSON (`NodeLoader`). */
export class NodeLoader {
  path = "";
  requestHeader: Record<string, string> = {};
  withCredentials = false;
  textures = new Map<string, Texture>();

  setPath(path: string): this { this.path = path; return this; }
  setRequestHeader(headers: Record<string, string>): this { this.requestHeader = { ...headers }; return this; }
  setWithCredentials(value: boolean): this { this.withCredentials = value; return this; }
  setTextures(textures: ReadonlyMap<string, Texture> | Record<string, Texture>): this {
    this.textures = textures instanceof Map ? new Map(textures) : new Map(Object.entries(textures));
    return this;
  }

  parse(input: NodeObjectDocument | string, hooks: NodeObjectHooks = {}): ImportedNodeObjects {
    return importNodeObjects(input, {
      resolveTexture: (uuid) => hooks.resolveTexture?.(uuid) ?? this.textures.get(uuid)!,
      ...hooks
    });
  }

  load(url: string, options: NodeObjectLoadOptions = {}): Promise<ImportedNodeObjects> {
    return loadNodeObjects(this.path + url, {
      headers: this.requestHeader,
      credentials: this.withCredentials ? "include" : "same-origin",
      resolveTexture: (uuid) => options.resolveTexture?.(uuid) ?? this.textures.get(uuid)!,
      ...options
    });
  }
}

/** Three.js-style `NodeMaterialLoader` facade returning the linked material map. */
export class NodeMaterialLoader extends NodeLoader {
  parseMaterial(material: LinkedMaterial, nodes: readonly LinkedNode[], hooks: NodeObjectHooks = {}): AuraMaterialSpec {
    const result = this.parse({ nodes, materials: [material], object: { uuid: `${material.uuid}:root`, material: material.uuid } }, hooks);
    return result.materials.get(material.uuid)!;
  }
}

/** Three.js-style `NodeObjectLoader` facade for linked node/material/object documents. */
export class NodeObjectLoader extends NodeLoader {}
