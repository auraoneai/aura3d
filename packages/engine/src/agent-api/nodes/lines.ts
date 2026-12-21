// threejs-parity lane L6 (docs/workflows/threejs-parity-gaps.md §5.6, SG-06 /
// AD-08): `lines.line/loop/segments/fat` factories producing `AuraLineNode`s
// for the `AA/compiler/lines.ts` handler. Thin variants draw `"lines"`-topology
// geometry; `dashed` and `fat` route through `Geometry.screenSpaceLineSegments`
// + `ScreenSpaceLineMaterial` (pixel-space width + `a_lineDistance` dashes).

import { TslNode } from "./tsl/ir.js";
import { AuraNodeBuilder } from "./builder.js";
import type { AuraColor, AuraLineNode, AuraMaterialSpec, AuraRuntimeNodeSpec, AuraVec3 } from "./types.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";

/** `positions`/`points` input: a flat tuple array, flat number array, or packed Float32Array. */
export type AuraLinePositionsInput = readonly AuraVec3[] | readonly number[] | Float32Array;

/** Line graphs use tsl.time, tsl.positionLocal, lines.distance() and fragment tsl.vertexColor.
 * Vertex expressions receive the original transformed arc length. The interpolated
 * lineDistanceNode result drives both dash phase and fragment expressions.
 */
export interface AuraLineNodes {
  /** Absolute local position, vec3. */
  readonly positionNode?: TslNode;
  /** World-distance coordinate, float. */
  readonly lineDistanceNode?: TslNode;
  /** Absolute width, float, in the stroke's units. */
  readonly widthNode?: TslNode;
  /** Linear RGB or RGBA multiplier for interpolated vertex and material color. */
  readonly fragmentNode?: TslNode;
  /** RGB or RGBA tint, mutually exclusive with fragmentNode. */
  readonly colorNode?: TslNode;
  readonly dashSizeNode?: TslNode;
  readonly gapSizeNode?: TslNode;
  readonly dashScaleNode?: TslNode;
  readonly dashOffsetNode?: TslNode;
  /** Float alpha multiplier. */
  readonly opacityNode?: TslNode;
  readonly alphaTest?: number;
}

/** Line graphs expose arc length in the first component of the TSL UV accessor. */
function distance(): TslNode {
  return new TslNode("vec2", { k: "builtin", name: "uv" }).x;
}

/** Zero-based expanded segment ordinal in WebGL2 and WebGPU, constant over each quad. */
function edgeIndex(): TslNode {
  return new TslNode("vec2", { k: "builtin", name: "uv" }).y;
}

export interface AuraLineOptions {
  /**
   * Cast a shadow. An alpha-tested (`alphaTest`) or blended (`transparent`, translucent colour) caster cuts its
   * footprint out of the shadow: points by their round / mapped / masked screen footprint, sprites by their map and
   * mask, lines by their stroke alpha (hashed when blended). Absent: points and blended strokes do not cast; opaque
   * sprites and strokes do.
   */
  readonly castShadow?: boolean;
  /** Animated strokes use the expanded-line shader even at one pixel. */
  readonly nodes?: AuraLineNodes;
  /** Point list (three's `geometry.setFromPoints` input). */
  readonly points?: AuraLinePositionsInput;
  /** Alias for `points` (three's `position` attribute). `points` wins when both are set. */
  readonly positions?: AuraLinePositionsInput;
  /** Per-point colors, interpolated between segment endpoints. */
  readonly colors?: readonly AuraColor[];
  readonly material?: AuraMaterialSpec;
  readonly name?: string;
  /** three's `LineDashedMaterial` — requires `gapSize > 0` (dashSize default 1). */
  readonly dashed?: boolean;
  readonly dashSize?: number;
  readonly gapSize?: number;
  readonly dashOffset?: number;
  /** Multiply arc length before adding dashOffset. */
  readonly dashScale?: number;
  /** Enable sample coverage on multisampled targets. */
  readonly alphaToCoverage?: boolean;
  readonly visible?: boolean;
  readonly runtime?: AuraRuntimeNodeSpec;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraFatLineOptions extends AuraLineOptions {
  /** Terminal cap. Only the two outer ends of a polyline receive caps. */
  readonly cap?: "butt" | "round" | "square";
  /** Fill the turn with a round join or leave adjacent segments butt-ended. */
  readonly join?: "round" | "none";
  /** Stroke width — CSS pixels (`worldUnits:false`, default) or world units. */
  readonly width?: number;
  /** Use camera-facing strokes with a world-space width instead of CSS pixels. */
  readonly worldUnits?: boolean;
}

/** Normalize any accepted positions input into a validated `AuraVec3[]`. */
export function normalizeLinePositions(input: AuraLinePositionsInput | undefined, minCount: number, label: string): AuraVec3[] {
  if (input === undefined) throw new Error(`${label} requires points or positions`);
  let out: AuraVec3[];
  if (input instanceof Float32Array || (Array.isArray(input) && typeof input[0] === "number")) {
    const flat = input as readonly number[] | Float32Array;
    if (flat.length % 3 !== 0) throw new Error(`${label} positions must be a multiple of 3 numbers`);
    out = [];
    for (let i = 0; i < flat.length; i += 3) {
      if (![flat[i], flat[i + 1], flat[i + 2]].every(Number.isFinite)) {
        throw new Error(`${label} point ${i / 3} must be a finite [x, y, z]`);
      }
      out.push([flat[i] as number, flat[i + 1] as number, flat[i + 2] as number]);
    }
  } else {
    out = (input as readonly AuraVec3[]).map((p, index) => {
      if (!Array.isArray(p) || p.length !== 3 || !p.every((v) => Number.isFinite(v))) {
        throw new Error(`${label} point ${index} must be a finite [x, y, z]`);
      }
      return [p[0], p[1], p[2]] as AuraVec3;
    });
  }
  // Zero points is a valid empty node (nothing drawn); a partial polyline is still an authoring error.
  if (out.length !== 0 && out.length < minCount) throw new Error(`${label} requires at least ${minCount} points (got ${out.length})`);
  return out;
}

/**
 * three's `computeLineDistances` (SG-06/AD-08 — the dash `a_lineDistance`
 * basis): cumulative Euclidean arc length.
 *  - `"line"`/`"loop"`: `d[0] = 0`, `d[i] = d[i-1] + |pᵢ − pᵢ₋₁|` — for `"loop"`
 *    a final element carries the closing-segment length so the wrap edge
 *    dashes correctly (three's LINE_LOOP wrap edge inherits a 0 distance; the
 *    extra entry here is strictly more correct and only consumed by the fat
 *    path, which draws real segment pairs).
 *  - `"segments"`: pairs accumulate continuously — `d[i] = d[i-1]` at each
 *    segment start (matching three's LineSegments.computeLineDistances, where
 *    a segment's start picks up the previous segment's end distance).
 */
export function computeLineDistances(positions: readonly AuraVec3[], mode: "line" | "loop" | "segments"): readonly number[] {
  if (positions.length === 0) return [];
  const distances: number[] = [0];
  if (mode === "segments") {
    if (positions.length % 2 !== 0) throw new Error("segments line distances require an even point count");
    for (let i = 0; i < positions.length; i += 2) {
      const start = positions[i]!;
      const end = positions[i + 1]!;
      distances[i] = i === 0 ? 0 : distances[i - 1]!;
      distances[i + 1] = distances[i]! + segmentLength(start, end);
    }
    return distances;
  }
  for (let i = 1; i < positions.length; i += 1) {
    distances[i] = distances[i - 1]! + segmentLength(positions[i - 1]!, positions[i]!);
  }
  if (mode === "loop" && positions.length > 0) {
    distances.push(distances[positions.length - 1]! + segmentLength(positions[positions.length - 1]!, positions[0]!));
  }
  return distances;
}

function segmentLength(a: AuraVec3, b: AuraVec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** @internal Validate both authored builders and restored line snapshots. */
export function validateLineDashOptions(options: Pick<AuraLineOptions, "dashed" | "dashSize" | "gapSize" | "dashOffset" | "dashScale" | "alphaToCoverage">, label: string): void {
  if (options.dashScale !== undefined && (!Number.isFinite(options.dashScale) || options.dashScale <= 0)) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} dashScale must be positive and finite`);
  }
  if (options.alphaToCoverage !== undefined && typeof options.alphaToCoverage !== "boolean") {
    throw new AuraRuntimeError("invalid-line-spec", `${label} alphaToCoverage must be boolean`);
  }
  const dashSize = options.dashSize ?? (options.dashed ? 1 : 0);
  const gapSize = options.gapSize ?? 0;
  if (!Number.isFinite(dashSize) || dashSize < 0 || !Number.isFinite(gapSize) || gapSize < 0) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} dashSize and gapSize must be non-negative finite numbers`);
  }
  if (options.dashOffset !== undefined && !Number.isFinite(options.dashOffset)) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} dashOffset must be finite`);
  }
  if (options.dashed === true || dashSize > 0) {
    if (gapSize <= 0) throw new AuraRuntimeError("invalid-line-spec", `${label} dashed lines require a positive gapSize (three's LineDashedMaterial)`);
    if (dashSize <= 0) throw new AuraRuntimeError("invalid-line-spec", `${label} dashSize must be positive when dashed`);
  } else if (options.gapSize !== undefined || options.dashOffset !== undefined || options.dashScale !== undefined) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} gapSize, dashScale and dashOffset require dashed lines`);
  }
}

type LineStrokeSpec = Pick<AuraLineNode, "line" | "width" | "worldUnits" | "cap" | "join">;

/** @internal Width for explicitly expanded strokes, before applying dash defaults. */
export function expandedLineWidth({ line, width, worldUnits }: LineStrokeSpec): number | undefined {
  if (line === "fat" || (line === "segments" && (width !== undefined || worldUnits !== undefined))) return width ?? 1;
  return undefined;
}

/** @internal Validate width fields for restored snapshots as well as authored lines. */
export function validateLineStrokeOptions(spec: LineStrokeSpec, label: string): void {
  if (spec.cap !== undefined && (!["butt", "round", "square"].includes(spec.cap) || spec.line !== "fat" && spec.line !== "segments")) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} cap requires an expanded butt, round or square stroke`);
  }
  if (spec.join !== undefined && (spec.line !== "fat" || !["round", "none"].includes(spec.join))) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} join requires lines.fat with round or none`);
  }
  const width = expandedLineWidth(spec);
  if (width === undefined && (spec.width !== undefined || spec.worldUnits !== undefined)) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} width and worldUnits require fat or segments lines`);
  }
  if (width !== undefined && (!Number.isFinite(width) || width <= 0)) {
    throw new AuraRuntimeError("invalid-line-spec", `${label} width must be a positive finite number`);
  }
}

function lineNode(kind: AuraLineNode["line"], options: AuraFatLineOptions, minCount: number, label: string): AuraLineNode {
  const positions = normalizeLinePositions(options.points ?? options.positions, minCount, label);
  if (kind === "segments" && positions.length % 2 !== 0) {
    throw new Error(`${label} requires an even number of points (segment pairs)`);
  }
  if (options.colors !== undefined && options.colors.length !== positions.length) {
    throw new Error(`${label} colors must match positions length (${options.colors.length} colors, ${positions.length} points)`);
  }
  validateLineDashOptions(options, label);
  validateLineStrokeOptions({ ...options, line: kind }, label);
  return {
    kind: "line",
    line: kind,
    name: options.name,
    positions,
    colors: options.colors,
    material: options.material,
    ...(options.castShadow !== undefined ? { castShadow: options.castShadow } : {}),
    ...(options.nodes ? { nodes: options.nodes } : {}),
    dashed: options.dashed,
    dashSize: options.dashSize,
    gapSize: options.gapSize,
    dashOffset: options.dashOffset,
    dashScale: options.dashScale,
    alphaToCoverage: options.alphaToCoverage,
    cap: options.cap,
    join: options.join,
    width: options.width ?? (options.cap ? 1 : undefined),
    worldUnits: options.worldUnits,
    visible: options.visible,
    runtime: options.runtime,
    position: options.position,
    rotation: options.rotation,
    scale: options.scale
  };
}

/** Native thin lines have a fixed one-device-pixel width. Colors multiply material tint at each endpoint. Use lines.fat for CSS widths, caps and joins. */
export function line(options: AuraLineOptions): AuraNodeBuilder<AuraLineNode> {
  return new AuraNodeBuilder(lineNode("line", options, 2, "lines.line"));
}

/** `lines.loop({...})` — a closed polyline; the last point reconnects to the first (three's `LineLoop`). */
export function loop(options: AuraLineOptions): AuraNodeBuilder<AuraLineNode> {
  return new AuraNodeBuilder(lineNode("loop", options, 3, "lines.loop"));
}

/** Independent segment pairs, with an optional expanded stroke in CSS pixels or world units. */
export function segments(options: AuraFatLineOptions): AuraNodeBuilder<AuraLineNode> {
  return new AuraNodeBuilder(lineNode("segments", options, 2, "lines.segments"));
}

/**
 * `lines.fat({ width, worldUnits, dashed, dashSize, gapSize, dashOffset })`
 * Width is measured in CSS pixels or world units; both support dashes and
 * per-point color gradients. Colors multiply material tint. Joins default to round when a cap is requested and none otherwise.
 */
export function fat(options: AuraFatLineOptions): AuraNodeBuilder<AuraLineNode> {
  return new AuraNodeBuilder(lineNode("fat", options, 2, "lines.fat"));
}

/** LDraw-style conditional segments. Each endpoint pair has a pair of control points. */
export function conditional(options: Omit<AuraLineOptions, "nodes" | "dashed" | "dashSize" | "gapSize" | "dashOffset" | "dashScale" | "alphaToCoverage"> &
  { readonly controls: AuraLinePositionsInput }): AuraNodeBuilder<AuraLineNode> {
  const node = lineNode("segments", options, 2, "lines.conditional");
  const controls = normalizeLinePositions(options.controls, 2, "lines.conditional controls");
  if (controls.length !== node.positions.length) throw new Error("lines.conditional requires two controls per segment");
  return new AuraNodeBuilder<AuraLineNode>({ ...node, controls });
}

/** `lines.*` namespace (SG-06/AD-08). */
export const lines = { line, loop, segments, fat, conditional, distance, edgeIndex } as const;
