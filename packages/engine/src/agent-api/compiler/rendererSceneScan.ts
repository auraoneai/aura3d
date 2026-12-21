// Scene scans the production renderer mount and its retained-frame fast path share
// (moved from compiler/renderer.ts so compiler/retainedFramePath.ts can use them without
// importing the renderer).
import type { AuraSceneNode } from "../nodes/types.js";

export function sceneHasNodeKind(nodes: readonly AuraSceneNode[], kinds: ReadonlySet<string>): boolean {
  for (const node of nodes) {
    if (kinds.has(node.kind)) return true;
    if (node.kind === "group" && Array.isArray(node.children) && sceneHasNodeKind(node.children, kinds)) return true;
  }
  return false;
}

export function sceneHasCustomMaterial(nodes: readonly AuraSceneNode[]): boolean {
  for (const node of nodes) {
    if (node.kind === "primitive" && node.material?.kind === "custom") return true;
    if (node.kind === "group" && Array.isArray(node.children) && sceneHasCustomMaterial(node.children)) return true;
  }
  return false;
}

export const PARITY_SURFACE_KINDS: ReadonlySet<string> = new Set(["cube-camera", "surface", "camera-array", "camera-stereo"]);
export const LENS_FLARE_KINDS: ReadonlySet<string> = new Set(["lensflare"]);

export function sceneHasDynamicProfileOrTargetLights(
  nodes: readonly AuraSceneNode[],
  lights: readonly { readonly photometricProfile?: unknown; readonly projectedImage?: unknown }[]
): boolean {
  for (let i = 0; i < lights.length; i += 1) {
    const light = lights[i]!;
    if (light.photometricProfile !== undefined || light.projectedImage !== undefined) return true;
  }
  const visit = (list: readonly AuraSceneNode[]): boolean => {
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]!;
      if (node.kind === "light") {
        const l = node as unknown as Record<string, unknown>;
        if (
          l["targetHandle"] !== undefined ||
          l["photometricProfile"] !== undefined ||
          l["profile"] !== undefined ||
          l["ies"] !== undefined ||
          l["projectedImage"] !== undefined ||
          l["projection"] !== undefined ||
          l["cookie"] !== undefined
        ) {
          return true;
        }
      } else if (node.kind === "group" && Array.isArray(node.children) && visit(node.children)) {
        return true;
      }
    }
    return false;
  };
  return visit(nodes);
}
