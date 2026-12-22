import { drawStateOf } from "../sceneMath.js";
import { billboardMaps } from "./billboardMaps.js";
import { pointQuads } from "./pointQuads.js";
import { billboardMaterial, billboardPars, pointVertexEnd, pointVertexPars } from "./shaders/billboards.js";
import { surfaceOutputs } from "../nodes/depthPreviewTarget.js";
import { compilePrimitiveControl } from "../nodes/primitiveGraph.js";
// threejs-parity lane L6 (docs/workflows/threejs-parity-gaps.md §5.6):
// C-36 node handlers for `kind: "line" | "points" | "sprite"` (SG-06/07/08,
// AD-08, SC-03). Handlers replace the `parityPending` table defaults — the
// compile-time gate on `A3D_PARITY_LINES` keeps flag-off behaviour identical
// to the old default (a `parity-not-implemented` validate error).
//
// Rendering notes:
//  - Thin lines draw `"lines"`-topology geometry through `UnlitMaterial`
//    (a_color vertex colours work on both the lean and generated paths).
//  - Dashed lines and expanded strokes draw real camera-facing quads via
//    `Geometry.screenSpaceLineSegments` + `ScreenSpaceLineMaterial` (width=1
//    for dashed-thin — the only route that shades dashes, and pixel-exact to
//    three's 1px stroke). `a_lineDistance` accumulates continuously across
//    segment pairs, matching three's `computeLineDistances`.
//  - Points/sprite parity behaviour (size attenuation, `gl_PointCoord` map
//    sampling, billboard reprojection) is contributed by the generated-path
//    ShaderFeatures `prd15.parityPoints` / `prd15.paritySprite`, gated on
//    `A3D_PARITY_LINES` and selected by material marker parameters.
//  - World-width lines use camera-facing geometry and the same distance and
//    color attributes as pixel-width lines.

import {
  Geometry,
  ScreenSpaceLineMaterial,
  UnlitMaterial,
  VertexBuffer,
  VertexFormat,
  createSpriteQuadGeometry,
  isTextureBinding,
  type RenderItem,
  type RenderMaterial
} from "@aura3d/rendering";
import { registerShaderChunk, registerStaticForwardShaderFeature, type ShaderFeature, type ShaderFeatureSelectInput } from "@aura3d/rendering/contracts";
import type { NodeHandler, SceneCompileContext } from "../../contracts/compiler.js";
import { registerNodeHandler } from "../../contracts/compiler.js";
import type { RenderState } from "@aura3d/rendering";
import type { AuraLineNode, AuraMaterialSpec, AuraPointsNode, AuraSpriteNode, AuraRuntimeNodeHandle, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import type { AuraCustomGeometrySpec } from "../RootGeometry.js";
import { normalizeGeometryAttributes } from "../RootGeometry.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeQueryState } from "../app/runtimeNodes.js";
import { parseAuraColor } from "../../contracts/sceneGraph.js";
import { colorToLinearRgba } from "../colorUtils.js";
import { localMatrixOf } from "../sceneGraph.js";
import { worldTransformOf } from "./sceneGraph.js";
import { expandedLineWidth, normalizeLinePositions, validateLineDashOptions, validateLineStrokeOptions } from "../nodes/lines.js";
import { lineSegmentPairs } from "../LineSegmentPairs.js";
import { getMaterialClipping } from "../nodes/scene.js";
import { AuraRuntimeError } from "./errors.js";
import { liveLineBindingFor, setLiveLineWriter, setLiveNodeReader, type LiveLineData, type LiveLineMount } from "./liveLines.js";
import { createTypedPointsGeometry, disposePointStreamController, mountPointStreamController, pointStreamControllerFor } from "./pointStream.js";

const L6_FLAG = "A3D_PARITY_LINES" as const;
/** Any non-"prd15" owner runs: "prd15" is the C-36 bridge/skip sentinel. */
const L6_OWNER = "prd11" as const;

// ── ShaderFeature chunks (generated path; dead code until a feature selects) ──

/** fragment-side sampler for `u_pointMap` (guarded — declared only under the map bit). */
const POINTS_PARS = "a3d_prd15_points_pars";
const POINTS_VERTEX_END = "a3d_prd15_points_vertex_end";
const POINTS_MATERIAL = "a3d_prd15_points_material";
const SPRITE_PARS = "a3d_prd15_sprite_pars";
const SPRITE_VERTEX_END = "a3d_prd15_sprite_vertex_end";

const POINT_ATTENUATE_BIT = 1;
const POINT_MAP_BIT = 2;
const POINT_ROUND_BIT = 4;
const POINT_QUAD_BIT = 8;
const POINT_UNCAPPED_BIT = 16;
const BILLBOARD_MASK_BIT = 32;
const POINT_TRANSFORM_BIT = 64;
const POINTS_VERTEX_PARS = "a3d_prd15_points_vertex_pars";

const parityPointsFeature: ShaderFeature = {
  id: "prd15.parityPoints",
  owner: "prd15",
  flag: L6_FLAG,
  hooks: ["vertex:pars", "fragment:pars", "vertex:end", "fragment:material"],
  chunks: [POINTS_VERTEX_PARS, POINTS_PARS, POINTS_VERTEX_END, POINTS_MATERIAL],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as RenderMaterial | undefined;
    const get = (name: string): unknown => (material as { getParameter?: (n: string) => unknown } | undefined)?.getParameter?.(name);
    let bits = isTextureBinding(get("u_billboardMask")) ? BILLBOARD_MASK_BIT : 0;
    if (get("u_spriteMode") === 1) return bits || undefined;
    if (get("u_pointTransformed") === 1) bits |= POINT_TRANSFORM_BIT;
    if (get("u_pointQuad") === 1) bits |= POINT_QUAD_BIT;
    if (get("u_pointUncapped") === 1) bits |= POINT_UNCAPPED_BIT;
    if (get("u_pointSizeAttenuation") === 1) bits |= POINT_ATTENUATE_BIT;
    if (isTextureBinding(get("u_pointMap"))) bits |= POINT_MAP_BIT;
    if (get("u_roundPoints") === 1) bits |= POINT_ROUND_BIT;
    return bits === 0 ? undefined : bits;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    const bits = typeof value === "number" ? value : 0;
    const out: Record<string, string | number | true> = { A3D_PARITY_POINTS: 1 };
    if (bits & POINT_ATTENUATE_BIT) out.A3D_PARITY_POINT_ATTENUATION = 1;
    if (bits & POINT_TRANSFORM_BIT) out.A3D_POINT_TRANSFORM = 1;
    if (bits & POINT_QUAD_BIT) out.A3D_POINT_QUAD = 1;
    if (bits & POINT_UNCAPPED_BIT) out.A3D_POINT_UNCAPPED = 1;
    if (bits & BILLBOARD_MASK_BIT) out.A3D_BILLBOARD_MASK = 1;
    if (bits & POINT_MAP_BIT) out.A3D_PARITY_POINT_MAP = 1;
    if (bits & POINT_ROUND_BIT) out.A3D_PARITY_POINT_ROUND = 1;
    return out;
  }
};

const paritySpriteFeature: ShaderFeature = {
  id: "prd15.paritySprite",
  owner: "prd15",
  flag: L6_FLAG,
  hooks: ["vertex:pars", "vertex:end"],
  chunks: [SPRITE_PARS, SPRITE_VERTEX_END],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as RenderMaterial | undefined;
    const value = (material as { getParameter?: (n: string) => unknown } | undefined)?.getParameter?.("u_spriteMode");
    return value === 1 ? true : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return value === true ? { A3D_PARITY_SPRITE: 1 } : {};
  }
};

let shaderFeaturesRegistered = false;

/**
 * Registers the L6 chunks + features. Runs at module import (this module is a lazy
 * chunk loaded for line/points/sprite nodes), and `compiler/lensFlare.ts` calls it
 * because its flare elements are `spriteMode` billboards that native WebGPU draws only
 * through `prd15.paritySprite`. Registry activation stays gated on `A3D_PARITY_LINES`
 * (flag-off selects nothing, so other draws are untouched). Idempotent.
 */
export function registerParityShaderFeatures(): void {
  if (shaderFeaturesRegistered) return;
  shaderFeaturesRegistered = true;

  registerShaderChunk({ name: POINTS_VERTEX_PARS, owner: "prd15", stage: "vertex", glsl: pointVertexPars });
  registerShaderChunk({ name: POINTS_PARS, owner: "prd15", stage: "fragment", glsl: billboardPars });
  registerShaderChunk({ name: POINTS_VERTEX_END, owner: "prd15", stage: "vertex", glsl: pointVertexEnd });
  registerShaderChunk({ name: POINTS_MATERIAL, owner: "prd15", stage: "fragment", glsl: billboardMaterial });
  registerShaderChunk({
    name: SPRITE_PARS,
    owner: "prd15",
    stage: "vertex",
    glsl: `uniform float u_spriteRotation;
uniform vec2 u_spriteCenter;
uniform float u_spriteSizeAttenuation;
#ifdef A3D_CLIPPING
uniform mat4 u_a3dSpriteViewToWorld;
uniform mat4 u_a3dSpriteWorldToObject;
#endif`
  });
  registerShaderChunk({
    name: SPRITE_VERTEX_END,
    owner: "prd15",
    stage: "vertex",
    // three's SpriteMaterial vertex program: anchor offset in view space,
    // rotated in the screen plane; sizeAttenuation:false scales by -viewZ so
    // the sprite keeps a constant screen fraction under perspective.
    glsl: `{
  vec3 a3dSpriteCenterWorld = (u_modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec4 a3dSpriteView = u_view * vec4(a3dSpriteCenterWorld, 1.0);
  vec2 a3dSpriteScale = vec2(length(u_modelMatrix[0].xyz), length(u_modelMatrix[1].xyz));
  if (u_spriteSizeAttenuation < 0.5 && u_projection[2][3] < -0.5) {
    a3dSpriteScale *= -a3dSpriteView.z;
  }
  vec2 a3dSpriteAligned = (a_position.xy - (u_spriteCenter - vec2(0.5))) * a3dSpriteScale;
  float a3dSpriteCos = cos(u_spriteRotation);
  float a3dSpriteSin = sin(u_spriteRotation);
  vec2 a3dSpriteRotated = vec2(
    a3dSpriteCos * a3dSpriteAligned.x - a3dSpriteSin * a3dSpriteAligned.y,
    a3dSpriteSin * a3dSpriteAligned.x + a3dSpriteCos * a3dSpriteAligned.y
  );
  a3dSpriteView.xy += a3dSpriteRotated;
  gl_Position = u_projection * a3dSpriteView;
  v_worldPosition = a3dSpriteCenterWorld;
#ifdef A3D_CLIPPING
  // The billboard is expanded in view space after the generator's ordinary
  // clip coordinates have been assigned. Reconstruct the expanded vertex;
  // clipping the source quad or the centre gives the wrong cut after a camera
  // rotation, sprite anchor, scale, or screen-plane rotation.
  // CPU-validated inverses avoid a second, lower-precision determinant test
  // in the vertex shader. For a global-only group, object-local coordinates
  // are unused and the pass may bind identity for a singular model.
  vec4 a3dSpriteClipWorld = u_a3dSpriteViewToWorld * a3dSpriteView;
  v_a3dClipWorld = a3dSpriteClipWorld.xyz / a3dSpriteClipWorld.w;
  v_a3dClipLocal = (u_a3dSpriteWorldToObject * vec4(v_a3dClipWorld, 1.0)).xyz;
#endif
}`
  });

  registerStaticForwardShaderFeature(parityPointsFeature);
  registerStaticForwardShaderFeature(paritySpriteFeature);
}

registerParityShaderFeatures();

// ── Shared helpers ──────────────────────────────────────────────────────────

/** Fail closed while the lane flag is off (identical code path to parityPending). */
function assertL6Flag(ctx: SceneCompileContext, kind: string): void {
  if (!ctx.flags.on(L6_FLAG)) {
    throw new AuraRuntimeError(
      "parity-not-implemented",
      `Aura3D scene node kind "${kind}" is not yet implemented (${L6_FLAG}). See docs/workflows/threejs-parity-gaps.md.`
    );
  }
}

type CanvasLike = { readonly width?: number; readonly height?: number; readonly clientWidth?: number };

function mountCanvas(ctx: SceneCompileContext): CanvasLike {
  return (ctx as { readonly canvas?: CanvasLike }).canvas ?? { width: 1, height: 1 };
}

function canvasDpr(ctx: SceneCompileContext): number {
  const canvas = mountCanvas(ctx);
  const width = canvas.width ?? 0;
  const client = canvas.clientWidth ?? 0;
  if (width > 0 && client > 0) return width / client;
  const globalDpr = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
  return Number.isFinite(globalDpr) && (globalDpr ?? 0) > 0 ? (globalDpr as number) : 1;
}

interface ParityRecord {
  maps?: ReturnType<typeof billboardMaps>;
  quads?: Geometry;
  quadRevision?: number;
  quadCount?: number;
  graphControl?: ReturnType<typeof compilePrimitiveControl>;
  readonly geometry: Geometry;
  material: UnlitMaterial | ScreenSpaceLineMaterial;
  readonly kind: "line" | "fat" | "points" | "sprite";
  readonly label: string;
  lineSegments?: readonly LineSegment[];
  lastDistanceMatrix?: Float32Array;
  lineData?: LineData;
  appliedGeometry?: AuraCustomGeometrySpec;
  /** Physics FX on WebGPU: the instanced unit sphere, its material and per-count placeholder arrays (see `gpuPointItem`). */
  gpu?: { readonly sphere: Geometry; readonly material: UnlitMaterial; matrices: Float32Array; colors: Float32Array };
  dispose(): void;
}

const PHYSICS_GPU_STREAMS = Symbol.for("aura3d.physicsFx.gpuStreams");
type PointGpuStreams = NonNullable<RenderItem["gpuStreams"]> & { readonly instanceCount?: number };

/**
 * A `points.stream` whose WebGPU solver packs per-particle instance buffers (`physics.mpm`): the node draws one
 * instanced unit sphere per particle, unlit, straight from the solver's buffers (`RenderItem.gpuStreams`), so the
 * frame shows the particles solved in that frame. The CPU `instanceTransforms` are identity placeholders that only
 * carry the count (the item is never culled per instance and casts no shadow).
 */
function gpuPointItem(record: ParityRecord, node: AuraPointsNode, handle: AuraRuntimeNodeHandle | undefined, streams: PointGpuStreams): RenderItem | undefined {
  const count = streams.instanceCount ?? 0;
  if (count <= 0 || !streams.instanceMatrices) return undefined;
  const base = record.material as UnlitMaterial;
  if (!record.gpu) {
    record.gpu = {
      sphere: Geometry.uvSphere(0.5, 12, 8),
      material: new UnlitMaterial({ name: `${record.label}:gpu`, color: base.getParameter("u_baseColor") as unknown as readonly [number, number, number, number], renderState: base.renderState }),
      matrices: new Float32Array(0),
      colors: new Float32Array(0)
    };
  }
  const gpu = record.gpu;
  if (gpu.matrices.length !== count * 16) {
    gpu.matrices = new Float32Array(count * 16);
    for (let i = 0; i < count; i += 1) { const o = i * 16; gpu.matrices[o] = 1; gpu.matrices[o + 5] = 1; gpu.matrices[o + 10] = 1; gpu.matrices[o + 15] = 1; }
    gpu.colors = new Float32Array(count * 4).fill(1);
  }
  return {
    geometry: gpu.sphere,
    material: gpu.material,
    ...drawStateOf(node),
    modelMatrix: modelMatrixFor(node, handle),
    label: `${record.label}:gpu`,
    frustumCulled: false,
    castShadow: false,
    instanceTransforms: gpu.matrices,
    ...(streams.instanceColors ? { instanceColors: gpu.colors } : {}),
    gpuStreams: streams
  };
}

function makeRecord(geometry: Geometry, material: UnlitMaterial | ScreenSpaceLineMaterial, kind: ParityRecord["kind"], label: string, lineSegments?: readonly LineSegment[], lastDistanceMatrix?: Float32Array): ParityRecord {
  return {
    geometry,
    material,
    kind,
    label,
    lineSegments,
    lastDistanceMatrix,
    dispose() {
      this.maps?.dispose();
      this.quads?.dispose();
      this.gpu?.sphere.dispose();
      this.gpu?.material.dispose();
      geometry.dispose();
      this.material.dispose();
    }
  };
}

/** T·R·S from the node's transform with live handle overrides (SG-09 mutable path). */
function modelMatrixFor(
  node: AuraTransformSpec,
  handle: { readonly position?: AuraVec3; readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3 } | undefined
): Float32Array {
  if (handle && "snapshot" in handle) {
    const world = runtimeNodeQueryState(handle as AuraRuntimeNodeHandle)?.worldMatrix;
    if (world) return world;
  }
  // A true scene-graph flatten can preserve a sheared world matrix that cannot
  // be reconstructed from the flattened node's decomposed TRS fields.
  const flattened = !handle ? worldTransformOf(node)?.matrix : undefined;
  if (flattened) return Float32Array.from(flattened);
  return localMatrixOf({
    ...node,
    position: handle?.position ?? node.position,
    rotation: handle?.rotation ?? node.rotation,
    scale: handle?.scale ?? node.scale
  }, new Float32Array(16));
}

function isVisible(node: { readonly visible?: boolean }, handle: { readonly visible?: boolean } | undefined): boolean {
  if (handle && "snapshot" in handle) return runtimeNodeEffectiveVisibility(handle as AuraRuntimeNodeHandle);
  return (handle?.visible ?? node.visible) !== false;
}

/** Flattened nodes retain their original material snapshot. Runtime material
 * replacement belongs to the source node referenced by the live handle. */
function materialClippingFor(node: { readonly material?: AuraMaterialSpec }, handle: AuraRuntimeNodeHandle | undefined) {
  const current = handle && "snapshot" in handle ? runtimeNodeQueryState(handle) : undefined;
  return getMaterialClipping(current ? current.node.material : node.material);
}

interface MaterialColorInput {
  readonly color?: string;
  readonly opacity?: number;
}

function materialRgba(spec: MaterialColorInput | undefined, fallback: readonly [number, number, number, number]): readonly [number, number, number, number] {
  if (spec?.color === undefined && spec?.opacity === undefined) return fallback;
  const [r, g, b, a] = spec?.color !== undefined ? parseAuraColor(spec.color) : fallback;
  return [r, g, b, a * (spec?.opacity !== undefined ? Math.min(1, Math.max(0, spec.opacity)) : 1)];
}

function transparentRenderState(spec: MaterialColorInput | undefined, forceTransparent: boolean | undefined): { blend: boolean; depthWrite: boolean; cullMode?: "none" } | undefined {
  const opacity = spec?.opacity ?? 1;
  if (forceTransparent === true || opacity < 0.999) return { blend: true, depthWrite: false };
  return undefined;
}

/**
 * `ScreenSpaceLineMaterial.renderState` requires the full RenderState (unlike
 * UnlitMaterial's Partial). Default matches Material's base state — only the
 * transparency fields come from `transparentRenderState`.
 */
function fullRenderState(partial: ReturnType<typeof transparentRenderState>): RenderState {
  return {
    depthTest: (partial as { readonly depthTest?: boolean } | undefined)?.depthTest ?? true,
    depthWrite: partial?.depthWrite ?? true,
    cullMode: "none",
    blend: partial?.blend ?? false,
    depthCompare: "less-equal",
    colorWrite: [true, true, true, true]
  };
}

const P3_C4 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "color", components: 4, offset: 12 }
]);

function vertexColorsGeometry(positions: readonly AuraVec3[], colors: readonly string[], topology: "lines" | "points", label: string): Geometry {
  if (colors.length !== positions.length) {
    throw new Error(`${label} colors must match positions length (${colors.length} colors, ${positions.length} points)`);
  }
  const vertices = new VertexBuffer(P3_C4, positions.length);
  positions.forEach((position, index) => {
    vertices.setAttribute(index, "position", position);
    vertices.setAttribute(index, "color", colorToLinearRgba(colors[index]!));
  });
  return new Geometry(vertices, null, topology);
}

/** Polyline → segment pairs; `"loop"` appends the closing edge (last → first). */
interface LineSegment {
  readonly startDistance?: number;
  readonly endDistance?: number;
  readonly start: AuraVec3;
  readonly end: AuraVec3;
  readonly startColor?: readonly [number, number, number, number];
  readonly endColor?: readonly [number, number, number, number];
}

type LineColor = readonly [number, number, number, number];
interface LineData {
  readonly distances?: readonly number[];
  readonly positions: readonly AuraVec3[];
  readonly colors?: readonly LineColor[];
  readonly indices?: readonly number[];
}

function segmentsForData(data: LineData, mode: AuraLineNode["line"], label: string, join?: AuraLineNode["join"]): LineSegment[] {
  const order = data.indices ?? data.positions.map((_, i) => i);
  const positions = order.map((i) => {
    const point = data.positions[i];
    if (!point) throw new RangeError(`${label} index ${i} is outside the positions`);
    return point;
  });
  const colors = data.colors ? order.map((i) => data.colors![i]!) : undefined;
  if (positions.length !== 0 && positions.length < (mode === "loop" ? 3 : 2)) throw new Error(`${label} has too few points`);
  if (mode === "segments" && positions.length % 2) throw new Error(`${label} requires an even number of points`);
  return lineSegmentPairs(mode, positions.length).map(([start, end]) => ({
    ...(mode === "fat" && join ? { join, joinStart: start !== 0, joinEnd: end !== positions.length - 1 } : {}),
    ...(data.distances ? { startDistance: data.distances[order[start]!]!, endDistance: data.distances[order[end]!]! } : {}),
    start: positions[start]!,
    end: positions[end]!,
    ...(colors ? { startColor: colors[start]!, endColor: colors[end]! } : {})
  }));
}

function lineDataFromSpec(spec: AuraCustomGeometrySpec): LineData {
  if (spec.topology !== undefined && spec.topology !== "lines") throw new Error("LINE_GEOMETRY_UNSUPPORTED: line topology must be lines");
  if (spec.normals || spec.tangents || spec.uvs || spec.uv1s || spec.attributes || spec.groups || spec.drawRange || spec.morphTargets) {
    throw new Error("LINE_GEOMETRY_UNSUPPORTED: line geometry accepts positions, colors and indices only");
  }
  // Color strings use the same parser as authored line colors; numeric arrays
  // are already linear data and are not gamma-converted a second time.
  const colorStrings = Array.isArray(spec.colors) && typeof spec.colors[0] === "string"
    ? Float32Array.from((spec.colors as readonly string[]).flatMap((color) => [...parseAuraColor(color)]))
    : spec.colors;
  const normalized = normalizeGeometryAttributes({ ...spec, colors: colorStrings });
  const positions = Array.from({ length: normalized.vertexCount }, (_, i): AuraVec3 => [
    normalized.positions[i * 3]!, normalized.positions[i * 3 + 1]!, normalized.positions[i * 3 + 2]!
  ]);
  const colors = normalized.colors ? Array.from({ length: normalized.vertexCount }, (_, i): LineColor => [
    normalized.colors![i * 4]!, normalized.colors![i * 4 + 1]!, normalized.colors![i * 4 + 2]!, normalized.colors![i * 4 + 3]!
  ]) : undefined;
  return { positions, ...(colors ? { colors } : {}), ...(normalized.indices ? { indices: Array.from(normalized.indices) } : {}) };
}

interface PendingLineAttribute {
  readonly name: string;
  readonly array: ArrayLike<number>;
  readonly offset: number;
}

function applyLineUpdates(data: LineData, updates: readonly PendingLineAttribute[]): LineData {
  const positions = data.positions.map((point) => [...point] as [number, number, number]);
  let colors = data.colors?.map((color) => [...color] as [number, number, number, number]);
  for (const update of updates) {
    const name = update.name.toLowerCase();
    const isPosition = name === "position" || name === "positions";
    const isColor = name === "color" || name === "colors";
    if (!isPosition && !isColor) throw new Error(`LINE_ATTRIBUTE_UNSUPPORTED: ${update.name}`);
    const width = isPosition ? 3 : 4;
    if (!Number.isInteger(update.offset) || update.offset < 0 || update.array.length % width !== 0 ||
        update.offset + update.array.length / width > positions.length) {
      throw new RangeError(`Line attribute "${update.name}" update exceeds its vertex range or has incomplete items`);
    }
    if (isColor && !colors) colors = positions.map(() => [1, 1, 1, 1]);
    const target = isPosition ? positions : colors!;
    for (let i = 0; i < update.array.length; i += 1) {
      const value = update.array[i]!;
      if (!Number.isFinite(value)) throw new RangeError(`Line attribute "${update.name}" must contain finite values`);
      target[update.offset + Math.floor(i / width)]![i % width] = value;
    }
  }
  return { positions, distances: data.distances, ...(colors ? { colors } : {}), ...(data.indices ? { indices: data.indices } : {}) };
}

/** Dash distances follow the transformed line, including non-uniform scale. */
function withWorldDistances(segments: readonly LineSegment[], matrix: Float32Array): (LineSegment & { startDistance: number; endDistance: number })[] {
  let distance = 0;
  return segments.map((segment) => {
    if (segment.startDistance !== undefined && segment.endDistance !== undefined) {
      return { ...segment, startDistance: segment.startDistance, endDistance: segment.endDistance };
    }
    const x = segment.end[0] - segment.start[0];
    const y = segment.end[1] - segment.start[1];
    const z = segment.end[2] - segment.start[2];
    const startDistance = distance;
    distance += Math.hypot(
      matrix[0]! * x + matrix[4]! * y + matrix[8]! * z,
      matrix[1]! * x + matrix[5]! * y + matrix[9]! * z,
      matrix[2]! * x + matrix[6]! * y + matrix[10]! * z
    );
    return { ...segment, startDistance, endDistance: distance };
  });
}

function runtimeIdOf(node: { readonly runtime?: { readonly id?: string }; readonly name?: string }): string {
  return node.runtime?.id ?? node.name ?? "anonymous";
}

// ── kind:"line" ─────────────────────────────────────────────────────────────

const lineRecords = new WeakMap<object, ParityRecord>();

function lineGraphBlends(node: AuraLineNode): boolean {
  return node.nodes !== undefined && node.nodes.alphaTest === undefined &&
    (node.nodes.opacityNode !== undefined || node.nodes.fragmentNode?.type === "vec4");
}

function lineMaterial(node: AuraLineNode, ctx: SceneCompileContext, segmentsList: readonly LineSegment[], label: string): UnlitMaterial | ScreenSpaceLineMaterial {
  const dashed = node.dashed === true || (node.dashSize ?? 0) > 0;
  const width = expandedLineWidth(node);
  const rgba = materialRgba(node.material, [1, 1, 1, 1]);
  const hasColorAlpha = segmentsList.some((segment) => (segment.startColor?.[3] ?? 1) < 1 || (segment.endColor?.[3] ?? 1) < 1);
  const renderState = overlayRenderState(node.material, transparentRenderState(node.material, lineGraphBlends(node) || hasColorAlpha || rgba[3] < 1));
  if (width !== undefined || dashed || node.nodes || node.alphaToCoverage) {
    return new ScreenSpaceLineMaterial({
      fog: node.material?.fog,
      ...(node.nodes ? { nodes: node.nodes } : {}),
      cap: node.cap,
      name: `${label}.fat`, color: rgba, width: width ?? 1,
      worldUnits: node.worldUnits === true,
      resolution: [Math.max(1, mountCanvas(ctx).width ?? 1), Math.max(1, mountCanvas(ctx).height ?? 1)],
      pixelRatio: canvasDpr(ctx),
      dashSize: dashed ? (node.dashSize ?? 1) : 0, gapSize: dashed ? (node.gapSize ?? 0) : 0,
      dashScale: node.dashScale, alphaToCoverage: node.alphaToCoverage ?? node.material?.alphaToCoverage,
      dashOffset: node.dashOffset ?? 0, renderState: fullRenderState(renderState)
    });
  }
  // Geometry always has a white default color, so adding colors later does not
  // need a shader/layout replacement.
  return new UnlitMaterial({ fog: node.material?.fog, name: label, color: rgba, pointSize: 1, vertexColors: true, renderState });
}

/**
 * `material.depthTest: false` on a line draws it over opaque geometry (three's helper lines): no depth
 * test or write, and the blended queue so it is drawn after the opaque pass.
 */
function overlayRenderState(spec: AuraMaterialSpec | undefined, base: ReturnType<typeof transparentRenderState>): ReturnType<typeof transparentRenderState> & { depthTest?: boolean } | undefined {
  if (spec?.depthTest !== false) return base;
  return { ...(base ?? {}), blend: true, depthWrite: false, depthTest: false };
}

function liveStrokeWidth(data: LiveLineData): number | undefined {
  return expandedLineWidth({ line: "segments", width: data.width, worldUnits: data.worldUnits });
}

function compileLiveLineRecord(node: AuraLineNode, ctx: SceneCompileContext, data: LiveLineData): ParityRecord {
  return compileLineRecord(node, ctx, data, { ...node, width: data.width, worldUnits: data.worldUnits });
}

/**
 * Rewrite a live segments line (helpers.live*) in place. The first non-empty write builds the record;
 * later writes reuse its vertex buffer. A layout change is applied before the next draw is collected.
 */
function writeLiveLineData(node: AuraLineNode, ctx: SceneCompileContext, data: LiveLineData): void {
  if (node.line !== "segments") throw new AuraRuntimeError("invalid-line-spec", "live line data requires a lines.segments node");
  if (data.positions.length % 2 !== 0) throw new AuraRuntimeError("invalid-line-spec", "live line data requires segment pairs");
  if (data.colors && data.colors.length !== data.positions.length) throw new AuraRuntimeError("invalid-line-spec", "live line colors must match its positions");
  const record = lineRecords.get(node);
  if (!record) {
    // First segments of a line that mounted empty: it is drawn from the next frame.
    if (data.positions.length === 0) return;
    lineRecords.set(node, compileLiveLineRecord(node, ctx, data));
    return;
  }
  const width = liveStrokeWidth(data);
  if ((record.kind === "fat") !== (width !== undefined)) return;
  if (record.material instanceof ScreenSpaceLineMaterial && width !== undefined) {
    const segments = segmentsForData(data, node.line, record.label);
    const matrix = record.lastDistanceMatrix ?? modelMatrixFor(node, undefined);
    record.geometry.updateScreenSpaceLineSegments(withWorldDistances(segments, matrix));
    record.lineSegments = segments;
    record.material.width = width;
    record.material.setParameter("u_lineWorldUnits", data.worldUnits === true ? 1 : 0);
  } else {
    record.geometry.updateLineSegments(data.positions, data.colors);
  }
  record.lineData = data;
}

setLiveNodeReader((handle) => runtimeNodeQueryState(handle as AuraRuntimeNodeHandle)?.node);
setLiveLineWriter((mount: LiveLineMount, data) => writeLiveLineData(mount.node as AuraLineNode, mount.ctx as SceneCompileContext, data));

function compileLineRecord(node: AuraLineNode, ctx: SceneCompileContext, initial?: LineData, style: AuraLineNode = node): ParityRecord {
  const label = `l6.line.${runtimeIdOf(node)}`;
  const positions = normalizeLinePositions(node.positions, 2, `line node "${label}"`);
  if (node.colors && node.colors.length !== positions.length) throw new Error(`${label} colors must match positions length`);
  if (node.linearColors && node.linearColors.length !== positions.length) throw new Error(`${label} linearColors must match positions length`);
  if (node.explicitDistances && node.distances?.length !== positions.length) throw new Error(`${label} distances must match positions length`);
  const data = initial ?? { positions, colors: node.linearColors ?? node.colors?.map(parseAuraColor),
    distances: node.explicitDistances ? node.distances : undefined };
  const segmentsList = segmentsForData(data, node.line, label, style.join ?? (style.cap ? "round" : undefined));
  validateLineDashOptions(style, label);
  validateLineStrokeOptions(style, label);
  const dashed = style.dashed === true || (style.dashSize ?? 0) > 0;
  if (node.controls && (node.nodes || node.line !== "segments" || expandedLineWidth(style) !== undefined || dashed ||
    normalizeLinePositions(node.controls, 2, label).length !== data.positions.length)) {
    throw new Error("lines.conditional requires thin segment pairs with matching control points");
  }
  if (expandedLineWidth(style) !== undefined || dashed || style.nodes || style.alphaToCoverage) {
    const initialMatrix = modelMatrixFor(node, undefined);
    const geometry = Geometry.screenSpaceLineSegments(withWorldDistances(segmentsList, initialMatrix));
    const record = makeRecord(geometry, lineMaterial(style, ctx, segmentsList, label), "fat", label, segmentsList, initialMatrix);
    record.lineData = data;
    return record;
  }

  const geometry = Geometry.lineSegments(
    segmentsList.flatMap((segment) => [segment.start, segment.end]),
    data.colors ? segmentsList.flatMap((segment) => [segment.startColor!, segment.endColor!]) : undefined
  );
  const record = makeRecord(geometry, lineMaterial(style, ctx, segmentsList, label), "line", label);
  record.lineData = data;
  return record;
}

export const lineNodeHandler: NodeHandler<{ readonly kind: "line" }> = {
  kind: "line",
  owner: L6_OWNER,
  flag: L6_FLAG,
  compile(node, ctx, out) {
    assertL6Flag(ctx, "line");
    const lineNode = node as AuraLineNode;
    if (normalizeLinePositions(lineNode.positions, 2, `line node "l6.line.${runtimeIdOf(lineNode)}"`).length === 0) {
      // A live line (helpers.live*) is authored empty; its binding carries the first frame's segments.
      const live = liveLineBindingFor(lineNode.runtime);
      if (live) {
        if (live.initial && live.initial.positions.length > 0) lineRecords.set(node, compileLiveLineRecord(lineNode, ctx, live.initial));
        out.feature("vfx.parityLines");
        return;
      }
      ctx.degrade({ code: "option-ignored", nodeId: runtimeIdOf(lineNode), message: "GEOMETRY_EMPTY: line has no points; nothing is drawn" });
      out.feature("vfx.parityLines");
      return;
    }
    const record = compileLineRecord(lineNode, ctx);
    lineRecords.set(node, record);
    out.feature("vfx.parityLines");
  },
  update(node, handle, ctx, out, _timeSeconds) {
    type LineHandle = AuraRuntimeNodeHandle & {
      readonly __parityL2Geometry?: AuraCustomGeometrySpec;
      __parityL2AttributeUpdates?: PendingLineAttribute[];
    };
    const lineNode = node as AuraLineNode;
    const liveHandle = handle as LineHandle | undefined;
    const query = liveHandle && "snapshot" in liveHandle ? runtimeNodeQueryState(liveHandle) : undefined;
    const spec = query?.geometry ?? liveHandle?.__parityL2Geometry;
    const updates = liveHandle?.__parityL2AttributeUpdates ?? [];
    // helpers.live*: tell the bound helper where this node is mounted; it rewrites the buffer later in the frame.
    const live = liveLineBindingFor(liveHandle);
    if (live && (live.mount?.node !== lineNode || live.mount.ctx !== ctx)) {
      live.mount = {
        node: lineNode,
        ctx,
        readStroke: () => {
          const current = lineRecords.get(lineNode);
          if (!current?.lineData) return undefined;
          const material = current.material;
          return material instanceof ScreenSpaceLineMaterial
            ? { ...current.lineData, width: material.width, worldUnits: material.getParameter("u_lineWorldUnits") === 1 }
            : current.lineData;
        }
      };
    }
    let record = lineRecords.get(node);
    if (record && live?.initial && (record.kind === "fat") !== (liveStrokeWidth(live.initial) !== undefined)) {
      // The prior frame's collector may already have held a reference when the reader changed layouts.
      const next = compileLiveLineRecord(lineNode, ctx, live.initial);
      record.dispose();
      record = next;
      lineRecords.set(node, record);
    }
    if (!record) {
      // Empty source lines still acquire resources when populated later via a
      // handle. No GPU objects are allocated until there is a segment to draw.
      if (!spec) return;
      let data = lineDataFromSpec(spec);
      if (!query?.geometry && updates.length) data = applyLineUpdates(data, updates);
      if (!segmentsForData(data, lineNode.line, runtimeIdOf(lineNode)).length) return;
      record = compileLineRecord(lineNode, ctx, data);
      record.appliedGeometry = spec;
      lineRecords.set(node, record);
      if (liveHandle) liveHandle.__parityL2AttributeUpdates = [];
    } else if (record.lineData && ((spec && spec !== record.appliedGeometry) || updates.length > 0)) {
      let data = spec && spec !== record.appliedGeometry ? lineDataFromSpec(spec) : record.lineData;
      // Query snapshots incorporate queued writes after setGeometry. Before a
      // query snapshot exists, replay the handle's copied writes on our data.
      if (!query?.geometry && updates.length) data = applyLineUpdates(data, updates);
      const segments = segmentsForData(data, lineNode.line, record.label, lineNode.join ?? (lineNode.cap ? "round" : undefined));
      const matrix = modelMatrixFor(lineNode, handle);
      if (record.kind === "fat") {
        record.geometry.updateScreenSpaceLineSegments(withWorldDistances(segments, matrix));
        record.lastDistanceMatrix = matrix;
      } else {
        record.geometry.updateLineSegments(
          segments.flatMap((segment) => [segment.start, segment.end]),
          data.colors ? segments.flatMap((segment) => [segment.startColor!, segment.endColor!]) : undefined
        );
      }
      const needsBlend = lineGraphBlends(lineNode) || segments.some((segment) => (segment.startColor?.[3] ?? 1) < 1 || (segment.endColor?.[3] ?? 1) < 1) ||
        materialRgba(lineNode.material, [1, 1, 1, 1])[3] < 1 || lineNode.material?.depthTest === false;
      if (needsBlend !== record.material.renderState.blend) {
        const previous = record.material;
        record.material = lineMaterial(lineNode, ctx, segments, record.label);
        previous.dispose();
      }
      record.lineData = data;
      record.lineSegments = segments;
      record.appliedGeometry = spec;
      if (liveHandle) liveHandle.__parityL2AttributeUpdates = [];
    }
    if (!isVisible(lineNode, handle)) return;
    if ((record.kind === "line" || record.kind === "fat") && record.geometry.drawRange?.count === 0) return;
    const modelMatrix = modelMatrixFor(lineNode, handle);
    if (record.material instanceof ScreenSpaceLineMaterial) {
      if (record.material.lineProgram) record.material.setParameter("u_lineTime", _timeSeconds);
      const canvas = mountCanvas(ctx);
      record.material.setResolution(Math.max(1, canvas.width ?? 1), Math.max(1, canvas.height ?? 1), canvasDpr(ctx));
      if (record.lineSegments && (!record.lastDistanceMatrix || modelMatrix.some((value, index) => value !== record.lastDistanceMatrix![index]))) {
        record.geometry.updateScreenSpaceLineSegments(withWorldDistances(record.lineSegments, modelMatrix));
        record.lastDistanceMatrix = modelMatrix;
      }
    }
    const materialClipping = materialClippingFor(lineNode, handle);
    const item = {
      geometry: record.geometry,
      material: record.material,
      ...drawStateOf(node),
      ...(lineNode.castShadow !== undefined ? { castShadow: lineNode.castShadow } : {}),
      ...(materialClipping ? { materialClipping } : {}),
      modelMatrix,
      ...(record.material instanceof ScreenSpaceLineMaterial ? { frustumCulled: false } : {}),
      ...(lineNode.renderOrder === undefined ? {} : { renderOrder: lineNode.renderOrder }),
      label: record.label
    } satisfies RenderItem;
    const controls = lineNode.controls;
    if (!controls) out.addItems([item]);
    else {
      const positions = record.lineData!.positions;
      if (positions.length !== controls.length) throw new Error("lines.conditional control count changed");
      const items: RenderItem[] = [];
      for (let i = 0; i < positions.length; i += 2) {
        items.push({ ...item, label: `${item.label}.edge.${i / 2}`, castShadow: false,
          drawRange: { start: i, count: 2 }, conditionalLine: [positions[i]!, positions[i + 1]!, controls[i]!, controls[i + 1]!] });
      }
      out.addItems(items);
    }
  },
  dispose(node) {
    const live = liveLineBindingFor((node as AuraLineNode).runtime);
    if (live?.mount?.node === node) live.mount = undefined;
    const record = lineRecords.get(node);
    if (record) {
      record.dispose();
      lineRecords.delete(node);
    }
  }
};

// ── kind:"points" ───────────────────────────────────────────────────────────

const pointsRecords = new WeakMap<object, ParityRecord>();

export const pointsNodeHandler: NodeHandler<{ readonly kind: "points" }> = {
  kind: "points",
  owner: L6_OWNER,
  flag: L6_FLAG,
  compile(node, ctx, out) {
    assertL6Flag(ctx, "points");
    const n = node as AuraPointsNode;
    const graph = n.material?.primitiveGraph;
    const graphControl = graph && compilePrimitiveControl(graph, "points");
    const label = `l6.points.${runtimeIdOf(n)}`;
    // E6-00 P-02: a `points.stream` node mounts an engine-owned typed mirror; its data arrives through the handle.
    // P-01: a Float32Array cloud with typed (or no) colors builds its vertex buffer directly, no per-point objects.
    const typedColors = n.colors !== undefined && !Array.isArray(n.colors);
    const typed = n.stream === undefined && n.positions instanceof Float32Array && (n.colors === undefined || typedColors);
    let geometry: Geometry;
    let hasColors: boolean;
    if (n.stream) {
      const backend = (ctx.renderer as { readonly device?: { readonly kind?: string } } | undefined)?.device?.kind;
      geometry = mountPointStreamController(n.stream, { backend }).geometry;
      hasColors = n.stream.colors !== undefined;
    } else if (typed) {
      if (n.positions.length === 0) {
        ctx.degrade({ code: "option-ignored", nodeId: runtimeIdOf(n), message: "GEOMETRY_EMPTY: points node has no positions; nothing is drawn" });
        return;
      }
      geometry = createTypedPointsGeometry(n.positions as Float32Array, n.colors as never);
      hasColors = n.colors !== undefined;
    } else {
      const positions = normalizeLinePositions(n.positions, 1, `points node "${label}"`);
      if (positions.length === 0) {
        ctx.degrade({ code: "option-ignored", nodeId: runtimeIdOf(n), message: "GEOMETRY_EMPTY: points node has no positions; nothing is drawn" });
        return;
      }
      hasColors = n.colors !== undefined;
      geometry = hasColors
        ? vertexColorsGeometry(positions, n.colors as readonly string[], "points", label)
        : Geometry.points(positions);
    }
    const rgba = materialRgba(n.material, [1, 1, 1, 1]);
    const material = new UnlitMaterial({
      fog: n.material?.fog,
      name: label,
      color: rgba,
      pointSize: n.size ?? 1,
      sizeAttenuation: n.sizeAttenuation !== false,
      pointMaxScreen: n.maxScreen,
      ...(n.round === true ? { roundPoints: true } : {}),
      alphaTest: n.alphaTest ?? graph?.graph.alphaTest,
      vertexColors: hasColors,
      renderState: graph
        ? { blend: n.transparent ?? graph.transparent, depthWrite: n.material?.depthWrite ?? !graph.transparent, depthTest: n.material?.depthTest ?? true }
        : transparentRenderState(n.material, n.transparent ?? (n.alphaMap && !n.alphaTest ? true : undefined))
    });
    const record = makeRecord(geometry, material, "points", label);
    record.graphControl = graphControl;
    record.maps = billboardMaps(material, false, runtimeIdOf(n), ctx);
    record.maps.update(n.map, n.alphaMap);
    pointsRecords.set(node, record);
    out.feature("vfx.parityLines");
  },
  update(node, handle, ctx, out, _timeSeconds) {
    const record = pointsRecords.get(node);
    if (!record) return;
    if (!isVisible(node as AuraPointsNode, handle)) return;
    // A fixed-size point is `size` CSS px, so fold dpr in. An attenuated point scales by
    // 0.5 · render-target height ÷ view depth with that height already in device pixels, so dpr
    // must not be applied a second time: it made attenuated points dpr× too large on retina.
    const n = node as AuraPointsNode;
    const attenuated = n.sizeAttenuation !== false;
    const frame = record.graphControl?.(_timeSeconds);
    if (frame && frame.sizeOrAngle <= 0) return;
    if (frame) record.material.setParameter("u_baseColor", frame.rgba);
    record.maps?.update(n.map, n.alphaMap);
    const size = (frame?.sizeOrAngle ?? n.size ?? 1) * (attenuated ? 1 : canvasDpr(ctx));
    record.material.setParameter("u_pointSize", size);
    const materialClipping = materialClippingFor(n, handle);
    const gpuStreams = n.stream && handle ? (handle as unknown as Record<symbol, PointGpuStreams | undefined>)[PHYSICS_GPU_STREAMS] : undefined;
    if (gpuStreams && (ctx.renderer as { device?: { kind?: string } } | undefined)?.device?.kind === "webgpu") {
      const item = gpuPointItem(record, n, handle, gpuStreams);
      if (item) out.addItems([materialClipping ? { ...item, materialClipping } : item]);
      return;
    }
    // A stream draws only its committed prefix; zero points draws nothing (the range is a draw-count change, never a rebuild).
    const streamCount = n.stream ? pointStreamControllerFor(n.stream)?.drawCount : undefined;
    if (streamCount === 0) return;
    const count = streamCount ?? record.geometry.vertexBuffer.vertexCount;
    const nativeQuad = (ctx.renderer as { device?: { kind?: string } } | undefined)?.device?.kind === "webgpu";
    const expand = attenuated ? n.maxPointSize !== undefined : size > Math.min(n.maxPointSize ?? 64, 256);
    const quad = expand && !nativeQuad;
    if (record.material.getParameter("u_pointQuad") !== Number(quad)) record.material.setParameter("u_pointQuad", Number(quad));
    const uncapped = expand && (!attenuated || n.maxScreen === undefined);
    if (record.material.getParameter("u_pointUncapped") !== Number(uncapped)) record.material.setParameter("u_pointUncapped", Number(uncapped));
    if (quad && (!record.quads || record.quadRevision !== record.geometry.vertexBuffer.revision || record.quadCount !== count)) {
      record.quads = pointQuads(record.geometry, count, record.quads);
      record.quadRevision = record.geometry.vertexBuffer.revision;
      record.quadCount = count;
    }
    out.addItems([
      {
        geometry: quad ? record.quads! : record.geometry,
        ...(quad ? { frustumCulled: false } : {}),
        material: record.material,
        ...drawStateOf(node),
        ...(n.castShadow !== undefined ? { castShadow: n.castShadow } : {}),
        ...(materialClipping ? { materialClipping } : {}),
        ...(streamCount === undefined ? {} : { drawRange: { start: 0, count: streamCount * (quad ? 6 : 1) } }),
        modelMatrix: modelMatrixFor(n, handle),
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(node) {
    const record = pointsRecords.get(node);
    if (record) {
      const stream = (node as AuraPointsNode).stream;
      if (stream) {
        disposePointStreamController(stream);
        record.maps?.dispose();
        record.quads?.dispose();
        record.material.dispose();
      } else record.dispose();
      pointsRecords.delete(node);
    }
  }
};

// ── kind:"sprite" ───────────────────────────────────────────────────────────

const spriteRecords = new WeakMap<object, ParityRecord>();

export const spriteNodeHandler: NodeHandler<{ readonly kind: "sprite" }> = {
  kind: "sprite",
  owner: L6_OWNER,
  flag: L6_FLAG,
  compile(node, ctx, out) {
    assertL6Flag(ctx, "sprite");
    const n = node as AuraSpriteNode;
    const graph = n.material?.primitiveGraph;
    const rgba = materialRgba(n.material, [1, 1, 1, 1]);
    const color = n.color !== undefined ? (colorToLinearRgba(n.color).slice(0, 3) as [number, number, number]) : [rgba[0], rgba[1], rgba[2]] as [number, number, number];
    const graphControl = graph && compilePrimitiveControl(graph, "sprite", color);
    const label = `l6.sprite.${runtimeIdOf(n)}`;
    const geometry = createSpriteQuadGeometry();
    const material = new UnlitMaterial({
      fog: n.material?.fog,
      name: label,
      color: [color[0], color[1], color[2], rgba[3]],
      spriteMode: true,
      alphaTest: n.alphaTest ?? n.material?.alphaCutoff ?? graph?.graph.alphaTest,
      spriteCenter: n.center,
      spriteRotation: n.spriteRotation,
      spriteSizeAttenuation: n.sizeAttenuation !== false,
      renderState: graph
        ? { blend: graph.transparent, depthWrite: n.material?.depthWrite ?? !graph.transparent, depthTest: n.material?.depthTest ?? true }
        : transparentRenderState(n.material, (n.map || n.alphaMap) && !n.alphaTest ? true : undefined)
    });
    const record = makeRecord(geometry, material, "sprite", label);
    record.graphControl = graphControl;
    record.maps = billboardMaps(material, true, runtimeIdOf(n), ctx);
    record.maps.update(n.map, n.alphaMap);
    spriteRecords.set(node, record);
    out.feature("vfx.parityLines");
  },
  update(node, handle, ctx, out, _timeSeconds) {
    const record = spriteRecords.get(node);
    if (!record) return;
    if (!isVisible(node as AuraSpriteNode, handle)) return;
    const frame = record.graphControl?.(_timeSeconds);
    // A flattened group may have captured a copy before the live handle edited the source.
    const current = handle && "snapshot" in handle ? runtimeNodeQueryState(handle) : undefined;
    const sprite = current?.node.kind === "sprite" ? current.node : node as AuraSpriteNode;
    record.maps?.update(sprite.map, sprite.alphaMap);
    record.material.setParameter("u_spriteCenter", sprite.center ?? [0.5, 0.5]);
    record.material.setParameter("u_spriteRotation", frame?.sizeOrAngle ?? sprite.spriteRotation ?? 0);
    if (frame) {
      record.material.setParameter("u_baseColor", frame.rgba);
    }
    const materialClipping = materialClippingFor(node as AuraSpriteNode, handle);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(node),
        ...(sprite.castShadow !== undefined ? { castShadow: sprite.castShadow } : {}),
        ...surfaceOutputs((node as AuraSpriteNode).material),
        ...(materialClipping ? { materialClipping } : {}),
        modelMatrix: modelMatrixFor(node as AuraSpriteNode, handle),
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(node) {
    const record = spriteRecords.get(node);
    if (record) {
      record.dispose();
      spriteRecords.delete(node);
    }
  }
};

/** L6 handler table entries — registered when `compiler/lines.ts` loads. */
export const l6NodeHandlers = {
  line: lineNodeHandler,
  points: pointsNodeHandler,
  sprite: spriteNodeHandler
} as const;

registerNodeHandler(lineNodeHandler);
registerNodeHandler(pointsNodeHandler);
registerNodeHandler(spriteNodeHandler);
