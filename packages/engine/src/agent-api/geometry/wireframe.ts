import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";

interface WireframeGroup {
  readonly start: number;
  readonly count: number;
}

export interface WireframeInput {
  readonly positions: ArrayLike<number>;
  readonly colors?: ArrayLike<number>;
  readonly indices?: ArrayLike<number>;
  readonly groups?: readonly WireframeGroup[];
}

export interface WireframeStrokeGeometry {
  readonly positions: number[];
  readonly colors?: Float32Array;
  readonly sourceIndices: number[];
  readonly edgeIds: string[];
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] } | null;
}

type Point = readonly [number, number, number];

function computeWireframeBounds(positions: ArrayLike<number>): { readonly min: [number, number, number]; readonly max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const x = positions[i + axis]!;
      min[axis] = Math.min(min[axis]!, x);
      max[axis] = Math.max(max[axis]!, x);
    }
  }
  return { min, max };
}

/** Pure wireframe edge extractor matching `@aura3d/rendering` `wireframeStrokeGeometry` without pulling the rendering barrel. */
export function wireframeStrokeGeometry(input: WireframeInput): WireframeStrokeGeometry {
  if (input.positions.length % 3 !== 0) throw new RangeError("Position data must contain complete 3D vertices.");
  const vertexCount = input.positions.length / 3;
  const cornerCount = input.indices?.length ?? vertexCount;
  const read = (corner: number): Point => {
    const index = input.indices ? input.indices[corner]! : corner;
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount) throw new RangeError("Wireframe index is outside the position buffer.");
    const point: Point = [input.positions[index * 3]!, input.positions[index * 3 + 1]!, input.positions[index * 3 + 2]!];
    if (!point.every(Number.isFinite)) throw new RangeError("Wireframe positions must be finite.");
    return point;
  };
  const canonical = new Map<string, number>();
  for (let i = 0; i < vertexCount; i++) {
    const key = [input.positions[3 * i], input.positions[3 * i + 1], input.positions[3 * i + 2]].join(",");
    if (!canonical.has(key)) canonical.set(key, i);
  }
  const sourceIndices: number[] = [];
  const edgeIds: string[] = [];
  const sections = input.groups?.length
    ? input.groups
    : [{ start: 0, count: cornerCount }];
  const vertices: number[] = [];
  const visited = new Set<string>();
  for (const section of sections) {
    if (!Number.isInteger(section.start) || !Number.isInteger(section.count) || section.start < 0 || section.count < 0 || section.count % 3 !== 0 || section.start + section.count > cornerCount) {
      throw new RangeError("Wireframe groups must contain complete triangles inside the index buffer.");
    }
    for (let i = section.start; i < section.start + section.count; i += 3) {
      const corners = [read(i), read(i + 1), read(i + 2)] as const;
      for (let side = 0; side < 3; side += 1) {
        const a = corners[side]!;
        const b = corners[(side + 1) % 3]!;
        const aKey = canonical.get(a.join(","))!;
        const bKey = canonical.get(b.join(","))!;
        if (aKey === bKey) continue;
        const key = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
        if (!visited.has(key)) {
          visited.add(key);
          const start = i + side, end = i + (side + 1) % 3;
          sourceIndices.push(input.indices?.[start] ?? start, input.indices?.[end] ?? end);
          edgeIds.push(key);
          vertices.push(...a, ...b);
        }
      }
    }
  }
  let colors: Float32Array | undefined;
  if (input.colors) {
    const stride = input.colors.length === vertexCount * 3 ? 3 : 4;
    if (input.colors.length !== vertexCount * stride) throw new RangeError("Wireframe colors must match the vertex count.");
    colors = new Float32Array(sourceIndices.length * 4);
    for (let i = 0; i < sourceIndices.length; i++) {
      const base = sourceIndices[i]! * stride;
      for (let c = 0; c < 4; c++) {
        const channel = c === stride ? 1 : input.colors[base + c]!;
        if (!Number.isFinite(Math.fround(channel))) throw new RangeError("Wireframe colors must be finite.");
        colors[i * 4 + c] = channel;
      }
    }
  }
  return { positions: vertices, colors, sourceIndices, edgeIds, bounds: vertices.length ? computeWireframeBounds(vertices) : null };
}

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
