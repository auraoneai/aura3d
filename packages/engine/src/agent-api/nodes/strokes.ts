import { parseAuraColor } from "../../contracts/sceneGraph.js";
import { wireframeStrokeGeometry } from "@aura3d/rendering";
import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { AuraNodeBuilder } from "./builder.js";
import { computeLineDistances, fat, segments, type AuraFatLineOptions } from "./lines.js";
import type { AuraLineNode, AuraVec3 } from "./types.js";

export interface AuraStrokeSource {
  readonly positions: AuraCustomGeometrySpec["positions"];
  readonly indices?: AuraCustomGeometrySpec["indices"];
  readonly colors?: AuraCustomGeometrySpec["colors"];
  readonly topology?: AuraCustomGeometrySpec["topology"];
  /** Optional coordinates in source vertex order, in the same units as dashSize. */
  readonly distances?: ArrayLike<number>;
}

type Source = AuraStrokeSource | AuraLineNode | AuraNodeBuilder<AuraLineNode>;
type Style = Omit<AuraFatLineOptions, "points" | "positions" | "colors">;

function convert(input: Source, style: Style, pairs: boolean): AuraNodeBuilder<AuraLineNode> {
  const source = input instanceof AuraNodeBuilder ? input.toJSON() : input;
  const line = "line" in source ? source : undefined;
  const geometry = "line" in source ? undefined : source;
  if (geometry?.topology && geometry.topology !== "lines") throw new Error("Stroke conversion requires line topology");
  const sourceColors = Array.isArray(source.colors) && typeof source.colors[0] === "string"
    ? Float32Array.from((source.colors as readonly string[]).flatMap(color => [...parseAuraColor(color)]))
    : source.colors;
  const { positions, colors, indices, vertexCount } = normalizeGeometryAttributes({
    positions: source.positions, colors: sourceColors, indices: geometry?.indices
  });
  const order = indices ? Array.from(indices) : Array.from({ length: vertexCount }, (_, i) => i);
  const points = order.map((i): AuraVec3 => [positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!]);
  const options = { ...line, ...style, width: style.width ?? line?.width ?? 1, points, colors: undefined };
  const node = (pairs ? segments(options) : fat(options)).toJSON();
  const rgba = colors ? order.map((i) => [colors[4 * i]!, colors[4 * i + 1]!, colors[4 * i + 2]!, colors[4 * i + 3]!] as const) : line?.linearColors;
  const distances = source.distances;
  if (distances && distances.length !== vertexCount) throw new RangeError("Stroke distances must match source positions");
  const ordered = distances ? order.map(i => distances[i]!) : computeLineDistances(points, pairs ? "segments" : "line");
  if (ordered.some((d, i) => !Number.isFinite(Math.fround(d)) || (i > 0 && (!pairs || i % 2 === 1) && d < ordered[i - 1]!))) {
    throw new RangeError("Stroke distances must be finite and nondecreasing along each segment");
  }
  return new AuraNodeBuilder<AuraLineNode>({
    ...node, linearColors: rgba, distances: ordered,
    explicitDistances: line ? line.explicitDistances : distances !== undefined
  });
}

/** Copy in draw order. Computed arc lengths follow later position and transform edits. */
export const strokePath = {
  fromLine: (source: Source, style: Style = {}) => convert(source, style, false)
};

export const strokeSegments = {
  fromLineSegments: (source: Source, style: Style = {}) => convert(source, style, true),
  fromEdges: (source: Source, style: Style = {}) => convert(source, style, true)
};

export { wireframeStrokeGeometry };
