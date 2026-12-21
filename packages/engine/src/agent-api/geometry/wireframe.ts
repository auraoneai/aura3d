import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { wireframeStrokeGeometry } from "@aura3d/rendering/wireframe-edges";

// `wireframeStrokeGeometry` is owned by `@aura3d/rendering` (geometry/WireframeEdges.ts). The narrow
// subpath carries no GPU-resource imports, so this module stays out of the rendering barrel.
export { wireframeStrokeGeometry, type WireframeInput, type WireframeStrokeGeometry } from "@aura3d/rendering/wireframe-edges";

export function wireframeFromGeometry(source: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  const normalized = normalizeGeometryAttributes(source);
  const indices = normalized.indices
    ? Array.from(normalized.indices)
    : source.groups?.length ? Array.from({ length: normalized.vertexCount }, (_, i) => i) : undefined;
  const mesh = wireframeStrokeGeometry({
    positions: normalized.positions, colors: normalized.colors,
    indices,
    groups: source.groups
  });
  return {
    kind: "aura-custom-geometry",
    positions: mesh.positions,
    indices: [],
    ...(mesh.colors ? { colors: mesh.colors } : {}),
    topology: "lines"
  };
}
