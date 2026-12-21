// GU47 E-E (WP-5): `effects.outline({ targets })` — engine half. The option field lives in `effects.ts` (lane E-F);
// this file turns the authored node names into the renderer's `postprocess.outline.targets` match keys. The renderer
// (`packages/rendering/src/renderer/OutlineTargets.ts`) matches them against render-item labels: a primitive item ends
// with its node name, a model mesh starts with its model id (the node's runtime id, else its asset id).

import type { OutlineStyle } from "@aura3d/rendering";
import type { AuraEffectNode } from "./types.js";

/** The authored target names of an outline node (read through a local type: `AuraEffectNode` has no `targets`). */
export function outlineTargetsOfNode(node: AuraEffectNode | undefined): readonly string[] | undefined {
  const targets = (node as (AuraEffectNode & { readonly targets?: unknown }) | undefined)?.targets;
  if (!Array.isArray(targets)) return undefined;
  return targets.filter((name): name is string => typeof name === "string" && name.length > 0);
}

interface NamedSceneNode {
  readonly kind?: string;
  readonly name?: string;
  readonly runtime?: { readonly id?: string };
  readonly asset?: { readonly id?: string };
  readonly children?: readonly unknown[];
}

/**
 * Renderer match keys for target names: every name itself, plus for each scene node named (or runtime-addressed) by a
 * target its node name and, for a model, its model id. A target that names a group covers every node inside it, and a
 * target may itself sit inside groups. Order follows `targets`; duplicates are dropped.
 */
export function outlineTargetKeys(targets: readonly string[], nodes: Iterable<unknown> = []): string[] {
  const keys = new Set<string>();
  const wanted = new Set(targets);
  for (const name of targets) keys.add(name);
  const visit = (raw: unknown, inTarget: boolean): void => {
    if (raw === null || typeof raw !== "object") return;
    const node = raw as NamedSceneNode;
    const runtimeId = typeof node.runtime?.id === "string" ? node.runtime.id : undefined;
    const matched = inTarget || (node.name !== undefined && wanted.has(node.name)) || (runtimeId !== undefined && wanted.has(runtimeId));
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, matched);
    if (!matched) return;
    if (typeof node.name === "string" && node.name.length > 0) keys.add(node.name);
    if (node.kind === "model") {
      const modelId = runtimeId ?? node.asset?.id;
      if (typeof modelId === "string" && modelId.length > 0) keys.add(modelId);
    }
  };
  for (const raw of nodes) visit(raw, false);
  return [...keys];
}

const groupResolvedOutlines = new WeakMap<object, { readonly key: string; readonly node: object }>();

/**
 * The root nodes with every outline target that names a group replaced by the nodes inside it. The app flattens groups
 * away before the frame is compiled, so the names have to be resolved while the tree is still there. A node keeps its
 * identity unless its targets change.
 */
export function resolveOutlineGroupTargets<T extends object>(roots: readonly T[]): readonly T[] {
  let out: T[] | undefined;
  roots.forEach((node, index) => {
    const targets = (node as { effect?: unknown }).effect === "outline" ? outlineTargetsOfNode(node as unknown as AuraEffectNode) : undefined;
    if (!targets?.length) return;
    const keys = outlineTargetKeys(targets, roots), key = JSON.stringify(keys);
    if (key === JSON.stringify(targets)) return;
    let resolved = groupResolvedOutlines.get(node);
    if (resolved?.key !== key) groupResolvedOutlines.set(node, resolved = { key, node: { ...node, targets: keys } });
    (out ??= roots.slice())[index] = resolved.node as T;
  });
  return out ?? roots;
}

/**
 * Spread into the compiled outline options (`createProductionRuntimePostprocess`): `{ targets }` when the node names
 * targets (an empty list inks nothing), `{}` otherwise so an outline without targets compiles exactly as before.
 */
export function outlineTargetsField(node: AuraEffectNode | undefined, nodes: Iterable<unknown> = []): OutlineStyle & { readonly targets?: readonly string[] } {
  const targets = outlineTargetsOfNode(node);
  return targets === undefined ? {} : { targets: outlineTargetKeys(targets, nodes), ...outlineStyleOf(node!) };
}

export const outlineStyleFields = [
  "glow", "pulseFrequency", "pattern", "hiddenWidth", "hiddenGlow", "hiddenPulseFrequency", "hiddenPattern"
] as const satisfies readonly (keyof OutlineStyle)[];

export function validOutlineStyleField(key: string, value: unknown): boolean {
  return key === "pattern" || key === "hiddenPattern"
    ? value === "solid" || value === "stripes" || value === "dots"
    : typeof value === "number" && Number.isFinite(value);
}

export function outlineStyleOf(options: OutlineStyle | AuraEffectNode): OutlineStyle {
  const fields: Record<string, unknown> = {};
  for (const key of outlineStyleFields) {
    const value = (options as OutlineStyle)[key];
    if (value === undefined) continue;
    if (!validOutlineStyleField(key, value)) throw new RangeError(`Invalid outline ${key}`);
    fields[key] = value;
  }
  return fields;
}
