import type { ParityMesh } from "./Support";
import { wireframeStrokeGeometry, type WireframeInput } from "./WireframeEdges";

export { wireframeStrokeGeometry, type WireframeInput, type WireframeStrokeGeometry } from "./WireframeEdges";

/**
 * Produce one line segment per distinct triangle edge. Edge identity is based
 * on exact coordinates, so coincident vertices at UV or material seams share
 * a line. Indexed meshes can restrict traversal with groups; overlapping groups
 * still emit any shared edge only once. Lines retain first-encounter order.
 */
export function wireframeParityMesh(input: WireframeInput): ParityMesh {
  return { positions: wireframeStrokeGeometry(input).positions };
}

