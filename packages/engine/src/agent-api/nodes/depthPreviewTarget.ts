import type { AuraMaterialSpec, AuraSceneNode } from "./types.js";
import type { RenderItem } from "@aura3d/rendering";

export const depthSurfaceKeys = ["texture", "alphaMap", "alphaCutoff", "clipping", "displacementMap",
  "displacementScale", "displacementBias", "texCoords", "texTransforms", "allowOverride"] as const;

export function assertDepthPreviewTarget(kind: string, material: AuraMaterialSpec | undefined): void {
  if (material?.kind === "depth-preview" && !["primitive", "model", "batched", "sprite"].includes(kind)) {
    throw new Error(`DEPTH_PREVIEW_TARGET_UNSUPPORTED: material.depth requires triangle geometry, not ${kind} nodes`);
  }
}

export function assertDepthPreviewTargetTree(node: AuraSceneNode): void {
  if ("material" in node) assertDepthPreviewTarget(node.kind, node.material);
  if (node.kind === "group") for (const child of node.children) assertDepthPreviewTargetTree(child);
}

const NO_OUTPUTS = Object.freeze({});

/** Leave geometry and source textures on their native renderer paths. */
export function surfaceOutputs(spec?: AuraMaterialSpec): Pick<RenderItem, "depthOutput" | "shadowLightIds"> {
  if (spec?.kind === "depth-preview" && spec.depthPreview) {
    const { near, far, packing = "normalized" } = spec.depthPreview;
    return { depthOutput: { near, far, packing, ...(spec.alphaCutoff === undefined ? {} : { alphaCutoff: spec.alphaCutoff }) } };
  }
  return spec?.shadowLightIds ? { shadowLightIds: spec.shadowLightIds } : NO_OUTPUTS;
}
