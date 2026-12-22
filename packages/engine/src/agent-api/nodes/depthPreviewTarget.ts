import type { AuraMaterialSpec, AuraSceneNode } from "./types.js";

export { surfaceOutputs } from "./surfaceOutputs.js";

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

