/**
 * threejs-parity SG-10 (P2): `scene().overrideMaterial(material)` — three's
 * `scene.overrideMaterial`. Applied at snapshot time (`AuraSceneBuilder.toJSON`)
 * by rewriting the `material` of every mesh-like node, so the compiler,
 * instanced paths and the model material bridge all see the override through
 * their normal `node.material` input. Authored nodes are never mutated, so
 * `overrideMaterial(null)` restores the originals exactly.
 *
 * Sprite and point graphs apply only to compatible topologies. Depth
 * overrides retain billboard placement and native alpha/displacement inputs.
 */
import { depthSurfaceKeys } from "./depthPreviewTarget.js";
import type { AuraMaterialSpec, AuraSceneNode } from "./types.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { assertAuraCustomMaterialSpec } from "../compiler/customMaterial.js";

const OWNER = "scene().overrideMaterial";

export function assertAuraOverrideMaterial(spec: unknown): asserts spec is AuraMaterialSpec {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) {
    throw new AuraRuntimeError("invalid-material-spec", `${OWNER} expects a material spec such as material.pbr({...}) or material.custom({...}), or null to clear it`);
  }
  const record = spec as Record<string, unknown>;
  if (typeof record.toJSON === "function") {
    throw new AuraRuntimeError("invalid-material-spec", `${OWNER} received a node/builder, not a material spec`);
  }
  if (record.kind === "depth-preview") {
    if (!record.depthPreview) throw new AuraRuntimeError("invalid-material-spec", "Missing depth preview range");
    return;
  }
  if (record.kind !== undefined && record.kind !== "custom") {
    throw new AuraRuntimeError("invalid-material-spec", `${OWNER} received a "${String(record.kind)}" object, not a material spec`);
  }
  if (record.kind === "custom") assertAuraCustomMaterialSpec(record.custom, OWNER);
}

function replace(original: AuraMaterialSpec | undefined, spec: AuraMaterialSpec): AuraMaterialSpec | undefined {
  if (original?.allowOverride === false) return original;
  if (spec.kind !== "depth-preview" || !spec.depthPreview) return spec;
  const retained = Object.fromEntries(depthSurfaceKeys.flatMap(key =>
    original?.[key] === undefined ? [] : [[key, original[key]]]));
  if (original?.alphaMode === "mask" && original.alphaCutoff === undefined) retained.alphaCutoff = 0.5;
  return { ...retained, ...spec, depthPreview: { packing: "normalized", ...spec.depthPreview } };
}

function overrideNode(node: AuraSceneNode, spec: AuraMaterialSpec): AuraSceneNode {
  if (node.kind === "group") return { ...node, children: node.children.map(child => overrideNode(child, spec)) };
  if (spec.primitiveGraph) {
    const outputs = spec.primitiveGraph.graph.outputs;
    if ((node.kind === "sprite" && outputs?.spriteRotation) || (node.kind === "points" && outputs?.pointSize)) {
      return { ...node, material: replace(node.material, spec) };
    }
    return node;
  }
  switch (node.kind) {
    case "primitive": {
      if (node.text3D || node.geometry?.topology === "points") return node;
      const lod = node.lod && { ...node.lod, levels: node.lod.levels.map(level => ({
        ...level, material: replace(level.material ?? node.material, spec)
      })) };
      return { ...node, material: replace(node.material, spec), ...(lod ? { lod } : {}) };
    }
    case "model": {
      if (node.material?.allowOverride === false) return node;
      const { materialOverrides, ...rest } = node;
      const exempt = materialOverrides?.filter(slot => slot.material?.allowOverride === false);
      return { ...rest, material: replace(node.material, spec), ...(exempt?.length ? { materialOverrides: exempt } : {}) };
    }
    case "sprite":
      return spec.kind === "depth-preview" ? { ...node, material: replace(node.material, spec) } : node;
    case "batched":
      return { ...node, material: replace(node.material, spec) };
    default:
      return node;
  }
}

/** Pure: returns new nodes with every mesh-like node's material replaced by `spec`. */
export function applyOverrideMaterial(nodes: readonly AuraSceneNode[], spec: AuraMaterialSpec): AuraSceneNode[] {
  return nodes.map((node) => overrideNode(node, spec));
}
