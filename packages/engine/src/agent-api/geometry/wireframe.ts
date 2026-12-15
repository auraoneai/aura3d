import { wireframeStrokeGeometry } from "@aura3d/rendering";
import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";

export { wireframeStrokeGeometry };

export function wireframeFromGeometry(source: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  const normalized = normalizeGeometryAttributes(source);
  // The edge generator accepts index ranges for groups. Provide sequential
  // indices for a non-indexed source so its groups have the same meaning.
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
