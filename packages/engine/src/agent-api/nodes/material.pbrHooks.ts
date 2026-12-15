import type { AuraMaterialSpec } from "./types.js";
import { motionHookBySpec } from "../materials/motionHook.js";
import { materialNode, evaluateTsl, type TslInput, type TslNode } from "./tsl/index.js";
import { toNode } from "./tsl/ir.js";

export interface PbrHooks {
  readonly revision: string;
  readonly clipping?: NonNullable<AuraMaterialSpec["clipping"]>;
  /** Position after skinning, before geometry and world transforms. Use named numeric uniforms for animation. */
  readonly position?: TslInput;
  readonly color?: TslInput;
  readonly roughness?: TslInput;
  readonly metalness?: TslInput;
  readonly emissive?: TslInput;
  readonly normal?: TslInput;
}

/** Restrict position to expressions that also have a previous-pose evaluator. */
function motionBindings(position: TslNode, aliases: Readonly<Record<string, string>>) {
  const bindings = new Map<TslNode, string>();
  const seen = new Set<TslNode>();
  function visit(node: TslNode): void {
    if (seen.has(node)) return;
    seen.add(node);
    const data = node.data;
    switch (data.k) {
      case "uniform":
        if (!data.name || !aliases[data.name]) throw new TypeError("PBR position requires named numeric uniforms");
        bindings.set(node, aliases[data.name]!);
        return;
      case "const": return;
      case "builtin": if (data.name === "positionLocal") return; break;
      case "swizzle": return visit(data.src);
      case "matrix": case "op": case "construct": return data.args.forEach(visit);
    }
    throw new TypeError("PBR position requires a local expression with velocity support");
  }
  visit(position);
  return bindings;
}

/** The graph compiler generates matched forward, depth, four- and eight-influence variants. */
export function pbrHooks(options: PbrHooks): AuraMaterialSpec {
  if (typeof options.revision !== "string" || !options.revision.trim()) throw new TypeError("PBR hooks need a revision");
  const position = options.position === undefined ? undefined : toNode(options.position);
  const material = materialNode({
    roughnessNode: options.roughness ?? 0.5,
    metalnessNode: options.metalness ?? 0,
    ...(position ? { positionNode: position } : {}),
    ...(options.color === undefined ? {} : { colorNode: options.color }),
    ...(options.normal === undefined ? {} : { normalNode: options.normal }),
    ...(options.emissive === undefined ? {} : { emissiveNode: options.emissive })
  });
  const spec = material.custom!;
  Object.defineProperty(spec, "programRevision", { value: options.revision, enumerable: true });
  if (position) {
    const bindings = motionBindings(position, spec.uniformAliases ?? {});
    motionHookBySpec.set(spec, {
      snapshot(read) {
        const uniforms = new Map<TslNode, number | readonly number[]>();
        for (const [node, name] of bindings) {
          const value = read(name);
          if (typeof value === "number") uniforms.set(node, value);
          else if (Array.isArray(value) || ArrayBuffer.isView(value)) uniforms.set(node, Array.from(value as ArrayLike<number>));
          else throw new TypeError("Missing numeric motion uniform " + name);
        }
        return positionLocal => evaluateTsl(position, { positionLocal, uniforms }).value;
      }
    });
  }
  return options.clipping ? { ...material, clipping: options.clipping } : material;
}
