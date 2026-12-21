/**
 * 6.4.3 — material property accessors (three.js `materialColor`, `materialRoughness`, ...) for node materials.
 *
 * In three.js these read the material object's plain properties (`material.color`, `material.roughness`). An Aura3D
 * node material has no separate property set: its slots are the properties. Each accessor therefore reads the
 * expression of the matching slot of the same material (`materialRoughness` is the value of `roughnessNode`), or the
 * slot's default when the material does not set it. Read inside its own slot (for example `materialRoughness` inside
 * `roughnessNode`), an accessor gives the default, the value the slot would have without the expression. Both shader
 * emitters resolve the accessors through `MaterialPropertyTable`, so the value is the same expression on both back ends.
 */

import { MATERIAL_PROPERTY_TYPES, TslNode, constNode, toNode, type TslBuiltinName, type TslInput, type TslMaterialPropertyName, type TslType } from "./ir.js";
import type { TslMaterialNodeOptions } from "./emit.js";

export interface MaterialPropertyDefinition {
  readonly slot: keyof TslMaterialNodeOptions;
  readonly type: TslType;
  readonly fallback: readonly number[];
}

/** The accessor name, the slot it reads, its type and the slot's default. */
export const MATERIAL_PROPERTIES = {
  materialColor: { slot: "colorNode", type: "vec3", fallback: [1, 1, 1] },
  materialOpacity: { slot: "opacityNode", type: "float", fallback: [1] },
  materialEmissive: { slot: "emissiveNode", type: "vec3", fallback: [0, 0, 0] },
  materialRoughness: { slot: "roughnessNode", type: "float", fallback: [1] },
  materialMetalness: { slot: "metalnessNode", type: "float", fallback: [0] },
  materialNormal: { slot: "normalNode", type: "vec3", fallback: [] },
  materialAO: { slot: "aoNode", type: "float", fallback: [1] },
  materialIOR: { slot: "iorNode", type: "float", fallback: [1.5] },
  materialSpecularIntensity: { slot: "specularIntensityNode", type: "float", fallback: [1] },
  materialSpecularColor: { slot: "specularColorNode", type: "vec3", fallback: [1, 1, 1] },
  materialClearcoat: { slot: "clearcoatNode", type: "float", fallback: [0] },
  materialClearcoatRoughness: { slot: "clearcoatRoughnessNode", type: "float", fallback: [0] },
  materialSheen: { slot: "sheenColorNode", type: "vec3", fallback: [0, 0, 0] },
  materialSheenRoughness: { slot: "sheenRoughnessNode", type: "float", fallback: [0.5] },
  materialIridescence: { slot: "iridescenceNode", type: "float", fallback: [0] },
  materialIridescenceIOR: { slot: "iridescenceIORNode", type: "float", fallback: [1.3] },
  materialIridescenceThickness: { slot: "iridescenceThicknessNode", type: "float", fallback: [400] },
  materialAnisotropy: { slot: "anisotropyNode", type: "float", fallback: [0] },
  materialTransmission: { slot: "transmissionNode", type: "float", fallback: [0] },
  materialThickness: { slot: "thicknessNode", type: "float", fallback: [0] },
  materialAttenuationDistance: { slot: "attenuationDistanceNode", type: "float", fallback: [1e30] },
  materialAttenuationColor: { slot: "attenuationColorNode", type: "vec3", fallback: [1, 1, 1] },
  materialDispersion: { slot: "dispersionNode", type: "float", fallback: [0] },
  materialShininess: { slot: "shininessNode", type: "float", fallback: [30] },
  materialSpecular: { slot: "specularNode", type: "vec3", fallback: [0.005605392, 0.005605392, 0.005605392] }
} as const satisfies Record<TslMaterialPropertyName, MaterialPropertyDefinition>;

export type MaterialPropertyName = TslMaterialPropertyName;
export const MATERIAL_PROPERTY_NAMES = Object.keys(MATERIAL_PROPERTIES) as MaterialPropertyName[];

export function isMaterialProperty(name: string): name is MaterialPropertyName {
  return Object.hasOwn(MATERIAL_PROPERTIES, name);
}

/** Per-compilation resolution state: which slot is being emitted, so a slot reading its own property gets the default. */
export class MaterialPropertyTable {
  private readonly active = new Set<MaterialPropertyName>();
  constructor(private readonly options: TslMaterialNodeOptions) {}

  /** The node an accessor stands for, given how the emitter lowers a node (`normal` is the unmodified surface normal). */
  resolve(name: MaterialPropertyName, emit: (node: TslNode) => string, surfaceNormal: () => string): string {
    const definition = MATERIAL_PROPERTIES[name];
    const authored = this.options[definition.slot] as TslInput | undefined;
    if (authored === undefined || this.active.has(name)) {
      if (name === "materialNormal") return surfaceNormal();
      if (name === "materialColor" && authored === undefined && this.options.colorNode === undefined) return emit(constNode("vec3", [1, 1, 1]));
      return emit(constNode(definition.type, definition.fallback));
    }
    let node = toNode(authored);
    // colorNode may be a vec4: the accessor is its rgb, as three's `materialColor`.
    if (name === "materialColor" && node.type === "vec4") node = node.xyz;
    this.active.add(name);
    try { return emit(node); } finally { this.active.delete(name); }
  }

  /** Run `fn` while `slot`'s own property resolves to its default. */
  within<T>(slot: keyof TslMaterialNodeOptions, fn: () => T): T {
    const names = MATERIAL_PROPERTY_NAMES.filter((name) => MATERIAL_PROPERTIES[name].slot === slot);
    for (const name of names) this.active.add(name);
    try { return fn(); } finally { for (const name of names) this.active.delete(name); }
  }
}

export const materialPropertyBuiltin = (name: MaterialPropertyName): TslNode =>
  new TslNode(MATERIAL_PROPERTY_TYPES[name], { k: "builtin", name: name as TslBuiltinName });

/**
 * The options with every material property accessor replaced by the expression it stands for (see the module
 * comment). Used before a lit material is handed to the shader graph migration, which knows no material properties.
 * Nodes without accessors keep their identity, so uniforms and shared subtrees are not duplicated.
 */
export function substituteMaterialProperties(options: TslMaterialNodeOptions): TslMaterialNodeOptions {
  const slots = Object.entries(options).filter(([key, value]) => key.endsWith("Node") && value !== undefined);
  let uses = false;
  const seen = new Set<TslNode>();
  const scan = (node: TslNode): void => {
    if (uses || seen.has(node)) return;
    seen.add(node);
    if (node.data.k === "builtin" && isMaterialProperty(node.data.name)) { uses = true; return; }
    for (const child of children(node)) scan(child);
  };
  for (const [, value] of slots) if (value instanceof TslNode) scan(value);
  if (!uses) return options;
  const out: Record<string, unknown> = { ...options };
  for (const [key, value] of slots) {
    if (!(value instanceof TslNode)) continue;
    const active = new Set<MaterialPropertyName>(MATERIAL_PROPERTY_NAMES.filter((name) => MATERIAL_PROPERTIES[name].slot === key));
    out[key] = rewrite(value, options, active, new Map());
  }
  return out as TslMaterialNodeOptions;
}

function rewrite(node: TslNode, options: TslMaterialNodeOptions, active: Set<MaterialPropertyName>, memo: Map<TslNode, TslNode>): TslNode {
  const known = memo.get(node);
  if (known) return known;
  const d = node.data;
  let result = node;
  if (d.k === "builtin" && isMaterialProperty(d.name)) {
    const definition = MATERIAL_PROPERTIES[d.name];
    const authored = options[definition.slot] as TslInput | undefined;
    if (authored === undefined || active.has(d.name)) {
      result = d.name === "materialNormal" ? new TslNode("vec3", { k: "builtin", name: "normalWorld" }) : constNode(definition.type, definition.fallback);
    } else {
      active.add(d.name);
      let target = toNode(authored);
      if (d.name === "materialColor" && target.type === "vec4") target = target.xyz;
      result = rewrite(target, options, active, new Map());
      active.delete(d.name);
    }
  } else {
    const kids = children(node);
    const next = kids.map((child) => rewrite(child, options, active, memo));
    if (next.some((child, index) => child !== kids[index])) result = rebuild(node, next);
  }
  memo.set(node, result);
  return result;
}

/** True when any slot reads one of `names` (built-ins), through expressions and statement bodies alike. */
export function readsBuiltin(options: TslMaterialNodeOptions, names: ReadonlySet<string>): boolean {
  const seen = new Set<TslNode>();
  const visit = (node: TslNode): boolean => {
    if (seen.has(node)) return false;
    seen.add(node);
    if (node.data.k === "builtin" && names.has(node.data.name)) return true;
    return children(node).some(visit);
  };
  return Object.entries(options).some(([key, value]) => key.endsWith("Node") && value instanceof TslNode && visit(value));
}

/** Expression children of a node (statement blocks of a call are left alone: their reads go through `result`/`args`). */
function children(node: TslNode): TslNode[] {
  const d = node.data;
  switch (d.k) {
    case "op": case "construct": case "matrix": return [...d.args];
    case "swizzle": case "varying": return [d.src];
    case "texture": return [d.uv, ...(d.level ? [d.level] : []), ...(d.gradients ?? [])];
    case "element": return [d.index];
    case "textureQuery": return [d.level, ...(d.coord ? [d.coord] : [])];
    case "var": return [d.init];
    case "call": return [...d.args, d.result, ...blockNodes(d.block)];
    default: return [];
  }
}

function blockNodes(block: import("./ir.js").TslBlock): TslNode[] {
  const out: TslNode[] = [];
  for (const stmt of block) {
    switch (stmt.s) {
      case "decl": out.push(stmt.node); break;
      case "assign": out.push(stmt.value); break;
      case "if": for (const branch of stmt.branches) { out.push(branch.cond, ...blockNodes(branch.block)); } out.push(...blockNodes(stmt.otherwise ?? [])); break;
      case "loop": out.push(stmt.start, stmt.end, ...blockNodes(stmt.block)); break;
      case "return": if (stmt.value) out.push(stmt.value); break;
      default: break;
    }
  }
  return out;
}

function rebuild(node: TslNode, next: readonly TslNode[]): TslNode {
  const d = node.data;
  switch (d.k) {
    case "op": return new TslNode(node.type, { k: "op", op: d.op, args: next });
    case "construct": return new TslNode(node.type, { k: "construct", args: next });
    case "matrix": return new TslNode(node.type, { k: "matrix", form: d.form, args: next });
    case "swizzle": return new TslNode(node.type, { k: "swizzle", src: next[0]!, comps: d.comps });
    case "varying": return new TslNode(node.type, { k: "varying", src: next[0]!, ...(d.interpolation ? { interpolation: d.interpolation } : {}) });
    case "texture": {
      const [uv, ...rest] = next;
      return new TslNode(node.type, { k: "texture", sampler: d.sampler, uv: uv!,
        ...(d.level ? { level: rest[0]! } : {}), ...(d.gradients ? { gradients: [rest[0]!, rest[1]!] as const } : {}) });
    }
    case "element": return new TslNode(node.type, { k: "element", array: d.array, index: next[0]! });
    case "textureQuery": return new TslNode(node.type, { k: "textureQuery", query: d.query, sampler: d.sampler, level: next[0]!, ...(d.coord ? { coord: next[1]! } : {}) });
    default:
      // Statement-bearing nodes (var, call) are rewritten in place by the emitters' property table instead.
      throw new MaterialPropertyInStatement();
  }
}

/** A material property read inside an `Fn` body or a variable initializer: the lit program resolves it while emitting. */
export class MaterialPropertyInStatement extends Error {}
