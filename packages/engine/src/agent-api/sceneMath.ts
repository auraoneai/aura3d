// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

// FIRST import: the lane-13 look-lowering slot lives in this leaf. It must
// stay ahead of every other import here — `lanes/prd13.ts` installs the
// lowering at module scope, and a cyclic import order can run that lane
// body while this module is still mid-initialisation; keeping the binding
// first means it is live before any later import can suspend us.
import { getLookLowering } from "./sceneMath.lookLowering.js";
import type { AuraVec3, AuraColor, AuraTransformSpec, AuraSceneNode, AuraModelNode, AuraPrimitiveNode, AuraEffectNode, AuraLabelNode, AuraSceneSnapshot, AuraRuntimeNodeRegistry } from "./nodes/types.js";
import type { GltfBounds } from "./nodes/types/runtime.js";
import { AURA_NORMALIZED_MODEL_MAX_DIMENSION } from "./SceneGroundingUtils.js";
import { AuraSceneBuilder } from "./nodes/scene.js";
import { colorToClearColor } from "./colorUtils.js";
import { createCameraProjection } from "./RootRuntimeSupport.js";
import { lookAtMat4, multiplyMat4 } from "@aura3d/scene/math";
import { orbitAnimatedAngle, orbitAnimatedPosition } from "./compiler/actors.js";
import { resolveAnimationSeconds } from "./compiler/animation.js";
import { resolveCameraFrame } from "./compiler/camera.js";
import { resolveProductionCameraDepth, standardDepthCamera } from "./compiler/cameraDepth.js";
import { assertLegacyPivotHierarchySupported, assertValidPivot, hasNonzeroPivot } from "./pivotGuard.js";

export function seededRange(index: number, salt: number, min: number, max: number): number {
  const value = Math.sin((index + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  const normalized = value - Math.floor(value);
  return min + (max - min) * normalized;
}

export function normalizeQuaternion(rotation: readonly number[]): [number, number, number, number] {
  const length = Math.hypot(rotation[0] ?? 0, rotation[1] ?? 0, rotation[2] ?? 0, rotation[3] ?? 1) || 1;
  return [
    (rotation[0] ?? 0) / length,
    (rotation[1] ?? 0) / length,
    (rotation[2] ?? 0) / length,
    (rotation[3] ?? 1) / length
  ];
}

export function slerpQuaternion(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number
): [number, number, number, number] {
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    return normalizeQuaternion([
      a[0] + (bx - a[0]) * t,
      a[1] + (by - a[1]) * t,
      a[2] + (bz - a[2]) * t,
      a[3] + (bw - a[3]) * t
    ]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta) || 1;
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return normalizeQuaternion([
    a[0] * wa + bx * wb,
    a[1] * wa + by * wb,
    a[2] * wa + bz * wb,
    a[3] * wa + bw * wb
  ]);
}

export function rotationQuaternion(rotation: readonly number[]): Float32Array {
  const length = Math.hypot(rotation[0] ?? 0, rotation[1] ?? 0, rotation[2] ?? 0, rotation[3] ?? 1) || 1;
  const x = (rotation[0] ?? 0) / length;
  const y = (rotation[1] ?? 0) / length;
  const z = (rotation[2] ?? 0) / length;
  const w = (rotation[3] ?? 1) / length;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return new Float32Array([
    1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy), 0,
    2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx), 0,
    2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy), 0,
    0, 0, 0, 1
  ]);
}

export function transformPositions(positions: Float32Array, matrix: Float32Array): Float32Array {
  const output = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index]!;
    const y = positions[index + 1]!;
    const z = positions[index + 2]!;
    output[index] = matrix[0]! * x + matrix[4]! * y + matrix[8]! * z + matrix[12]!;
    output[index + 1] = matrix[1]! * x + matrix[5]! * y + matrix[9]! * z + matrix[13]!;
    output[index + 2] = matrix[2]! * x + matrix[6]! * y + matrix[10]! * z + matrix[14]!;
  }
  return output;
}

export function boundsFromPositions(positions: Float32Array): GltfBounds {
  const min: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let index = 0; index < positions.length; index += 3) {
    min[0] = Math.min(min[0], positions[index]!);
    min[1] = Math.min(min[1], positions[index + 1]!);
    min[2] = Math.min(min[2], positions[index + 2]!);
    max[0] = Math.max(max[0], positions[index]!);
    max[1] = Math.max(max[1], positions[index + 1]!);
    max[2] = Math.max(max[2], positions[index + 2]!);
  }
  return { min, max };
}

export function mergeBounds(a: GltfBounds, b: GltfBounds): GltfBounds {
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])]
  };
}

/** The camera's view, projection and combined matrices (column-major) for one frame. */
export function createCameraMatrices(snapshot: AuraSceneSnapshot, aspect: number, time: number, runtimeNodes?: AuraRuntimeNodeRegistry, depth: "frame" | "standard" = "frame"): { readonly view: Float32Array; readonly projection: Float32Array; readonly viewProjection: Float32Array } {
  const cameraSpec = snapshot.camera;
  const { target, eye } = resolveCameraFrame(snapshot, cameraSpec, time, runtimeNodes);
  const view = lookAtMat4([...eye], [...target], [...(cameraSpec.up ?? [0, 1, 0])]);
  // Validate the requested depth convention in both cases; "frame" builds the
  // matrix the renderer rasterizes with (reversed depth maps near to +1).
  const { projectionCamera } = resolveProductionCameraDepth(cameraSpec);
  const projection = createCameraProjection(depth === "frame" ? projectionCamera : standardDepthCamera(projectionCamera), aspect);
  return { view: new Float32Array(view), projection: new Float32Array(projection), viewProjection: new Float32Array(multiplyMat4(projection, view)) };
}

/**
 * Public query/picking view-projection. It always uses standard depth: x/y
 * projection is identical in every depth mode, and ray unprojection between
 * NDC z = -1 (near) and z = 1 (far) stays valid for reversed cameras.
 */
export function createViewProjection(snapshot: AuraSceneSnapshot, aspect: number, time: number, runtimeNodes?: AuraRuntimeNodeRegistry): Float32Array {
  return createCameraMatrices(snapshot, aspect, time, runtimeNodes, "standard").viewProjection;
}

export function createModelMatrix(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | undefined, bounds: GltfBounds, normalizeToUnit: boolean, time = 0): Float32Array {
  const pivot = node?.pivot;
  assertValidPivot(pivot);
  const pivoted = hasNonzeroPivot(pivot);
  if (pivoted && node?.lookAt !== undefined) {
    throw new Error("PIVOT_UNSUPPORTED_LOOK_AT: pivoted legacy nodes cannot use lookAt.");
  }
  if (pivoted && (node?.quaternion !== undefined || (node?.rotationOrder !== undefined && node.rotationOrder !== "ZYX"))) {
    throw new Error("PIVOT_UNSUPPORTED_LEGACY_ROTATION: pivoted legacy nodes require the default Euler rotation.");
  }
  const extent = [
    Math.max(0.001, bounds.max[0] - bounds.min[0]),
    Math.max(0.001, bounds.max[1] - bounds.min[1]),
    Math.max(0.001, bounds.max[2] - bounds.min[2])
  ] as const;
  const fitScale = resolveModelFitScale(node, extent, normalizeToUnit);
  const centerX = (bounds.min[0] + bounds.max[0]) / 2;
  const centerZ = (bounds.min[2] + bounds.max[2]) / 2;
  const baseSize = node?.kind === "primitive" ? primitiveSize(node) : [1, 1, 1] as const;
  const nodeScale = typeof node?.scale === "number" ? [node.scale, node.scale, node.scale] as const : node?.scale ?? [1, 1, 1] as const;
  const position = animatedPosition(node, time);
  const rotation = animatedRotation(node, time);
  const basis = rotationXYZ(rotation);
  const result = multiply4(
    translation(position[0], position[1], position[2]),
    multiply4(
      basis,
      multiply4(
        scaling(nodeScale[0] * baseSize[0] * fitScale, nodeScale[1] * baseSize[1] * fitScale, nodeScale[2] * baseSize[2] * fitScale),
        normalizeToUnit ? translation(-centerX, -bounds.min[1], -centerZ) : identity4()
      )
    )
  );
  if (pivoted && pivot) {
    // Size and model fit are inside the node transform, not part of its pivot.
    const x = pivot[0] * nodeScale[0], y = pivot[1] * nodeScale[1], z = pivot[2] * nodeScale[2];
    result[12] += pivot[0] - (basis[0]! * x + basis[4]! * y + basis[8]! * z);
    result[13] += pivot[1] - (basis[1]! * x + basis[5]! * y + basis[9]! * z);
    result[14] += pivot[2] - (basis[2]! * x + basis[6]! * y + basis[10]! * z);
    if (!result.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted model matrix must be finite.");
  }
  return result;
}

export function resolveModelFitScale(
  node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | undefined,
  extent: readonly [number, number, number],
  normalizeToUnit: boolean
): number {
  if (node?.kind === "model") {
    if (isPositiveFinite(node.targetHeight)) return node.targetHeight / extent[1];
    if (isPositiveFinite(node.targetLength)) return node.targetLength / Math.max(extent[0], extent[2]);
    if (isPositiveFinite(node.targetMaxDimension)) return node.targetMaxDimension / Math.max(extent[0], extent[1], extent[2]);
  }
  return normalizeToUnit ? AURA_NORMALIZED_MODEL_MAX_DIMENSION / Math.max(extent[0], extent[1], extent[2]) : 1;
}

export function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function shouldNormalizeModelNode(node: AuraModelNode | undefined): boolean {
  return node?.scaleMode !== "world";
}

export function animatedPosition(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | AuraLabelNode | undefined, time: number): AuraVec3 {
  const basePosition = node?.position ?? [0, 0, 0];
  if (!node?.animation) return basePosition;
  const speed = Math.max(0.05, node.animation.speed ?? 1);
  if (node.animation.clip === "orbit") {
    const seconds = resolveAnimationSeconds(node.animation, time);
    return orbitAnimatedPosition(node.animation, basePosition, seconds, speed);
  }
  if (node.animation.clip !== "float") return basePosition;
  return [basePosition[0], basePosition[1] + Math.sin(resolveAnimationSeconds(node.animation, time) * speed) * 0.08, basePosition[2]];
}

export function animatedRotation(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | AuraLabelNode | undefined, time: number): AuraVec3 {
  const baseRotation = node?.rotation ?? [0, 0, 0];
  if (!node?.animation) return baseRotation;
  if (node.kind === "model" && !isModelTransformAnimationClip(node.animation.clip)) return baseRotation;
  const speed = Math.max(0.05, node.animation.speed ?? 1);
  const seconds = resolveAnimationSeconds(node.animation, time);
  if (node.animation.clip === "turntable") {
    return [baseRotation[0], baseRotation[1] + seconds * speed * 0.72, baseRotation[2]];
  }
  if (node.animation.clip === "float") {
    return [baseRotation[0], baseRotation[1] + seconds * speed * 0.28, baseRotation[2]];
  }
  if (node.animation.clip === "orbit") {
    return [baseRotation[0], baseRotation[1] + orbitAnimatedAngle(seconds, speed), baseRotation[2]];
  }
  if (node.animation.clip === "pulse" || node.animation.clip === "walk") return baseRotation;
  return [baseRotation[0], baseRotation[1] + seconds * speed, baseRotation[2]];
}

export function isModelTransformAnimationClip(clip: string | undefined): boolean {
  return clip === "turntable" || clip === "float" || clip === "orbit";
}

export function primitiveSize(node: AuraPrimitiveNode): AuraVec3 {
  // SDF quad positions are already authored in world units by layoutSdfText.
  // Applying the public text size again here shrinks/grows the GPU quad twice.
  if (node.text3D?.backend === "sdf") return [1, 1, 1];
  if (typeof node.size === "number") return [node.size, node.size, node.size];
  const size = node.size;
  if (!size) return [1, 1, 1];
  if (size.length >= 3) return [size[0] ?? 1, size[1] ?? 1, size[2] ?? 1];
  // Two-element sizes are a 2D footprint shorthand; missing axes must never
  // reach the model matrix (undefined * x produced NaN matrices upstream).
  const s0 = size[0] ?? 1;
  const s1 = size[1] ?? 1;
  // `litPlane` spans X/Z (y = 0): [w, d] -> [w, 1, d]. Holds both for ground
  // planes and planes rotated upright (local Z -> world Y).
  if (node.primitive === "plane") return [s0, 1, s1];
  // Torus ring size + tube thickness: [ring, tube] -> [ring, ring, tube].
  if (node.primitive === "torus") return [s0, s0, s1];
  // Radially symmetric extrusions: [radius, height] -> [r, h, r].
  if (node.primitive === "cylinder" || node.primitive === "capsule") return [s0, s1, s0];
  return [s0, s1, 1];
}

export function multiply4(a: Float32Array, b: Float32Array): Float32Array {
  const output = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      output[column * 4 + row] =
        a[row]! * b[column * 4]! +
        a[4 + row]! * b[column * 4 + 1]! +
        a[8 + row]! * b[column * 4 + 2]! +
        a[12 + row]! * b[column * 4 + 3]!;
    }
  }
  return output;
}

export function translation(x: number, y: number, z: number): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, y, z, 1
  ]);
}

export function identity4(): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ]);
}

export function scaling(x: number, y: number, z: number): Float32Array {
  return new Float32Array([
    x, 0, 0, 0,
    0, y, 0, 0,
    0, 0, z, 0,
    0, 0, 0, 1
  ]);
}

export function rotationXYZ(rotation: AuraVec3): Float32Array {
  const [x, y, z] = rotation;
  const cx = Math.cos(x); const sx = Math.sin(x);
  const cy = Math.cos(y); const sy = Math.sin(y);
  const cz = Math.cos(z); const sz = Math.sin(z);
  const rx = new Float32Array([1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1]);
  const ry = new Float32Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]);
  const rz = new Float32Array([cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return multiply4(rz, multiply4(ry, rx));
}

export function colorToRgb(color: AuraColor): readonly [number, number, number] {
  const clear = colorToClearColor(color);
  return [clear[0], clear[1], clear[2]];
}

export function mixRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): readonly [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

export function scaleRgb(value: readonly [number, number, number], scale: number): readonly [number, number, number] {
  return clampRgb([value[0] * scale, value[1] * scale, value[2] * scale]);
}

export function clampRgb(value: readonly [number, number, number]): readonly [number, number, number] {
  return [
    clamp01(value[0]),
    clamp01(value[1]),
    clamp01(value[2])
  ];
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function normalize3(value: AuraVec3): AuraVec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

/** Orthonormal width and height axes for an authored rectangular light. */
export function rectBasisFromDirection(direction: AuraVec3, worldRotation?: Float32Array): { readonly right: AuraVec3; readonly up: AuraVec3 } {
  const [dx, dy, dz] = normalize3(direction);
  // Project the emitter's local up into the aim plane to retain roll even with an explicit target.
  const hint: AuraVec3 = worldRotation ? [worldRotation[4]!, worldRotation[5]!, worldRotation[6]!] : [0,1,0];
  const projected: AuraVec3 = [hint[1]*dz-hint[2]*dy, hint[2]*dx-hint[0]*dz, hint[0]*dy-hint[1]*dx];
  const right = normalize3(worldRotation && Math.hypot(...projected) > 1e-6 ? projected :
    Math.abs(dy) > 0.999 ? [0, -dz, dy] : [dz, 0, -dx]);
  const up = normalize3([
    dy * right[2] - dz * right[1],
    dz * right[0] - dx * right[2],
    dx * right[1] - dy * right[0]
  ]);
  return { right, up };
}

export function mix3(a: AuraVec3, b: AuraVec3, t: number): AuraVec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** An authored group and its half-open range in a completed flattened scene. */
export interface SceneGroupSpan {
  readonly group: Extract<AuraSceneNode, { readonly kind: "group" }>;
  /** Authored group ancestors, from the outermost to the immediate parent. */
  readonly ancestors: readonly Extract<AuraSceneNode, { readonly kind: "group" }>[];
  readonly start: number;
  readonly end: number;
}

export interface SceneFlattenOptions {
  /** Called in authored pre-order after the entire flatten succeeds. */
  readonly onGroupSpan?: (span: SceneGroupSpan) => void;
}

/** @internal A single occurrence visited while lowering a scene. */
export interface SceneFlattenVisit {
  readonly node: AuraSceneNode;
  /** Present for a group, including an empty group. */
  readonly children?: readonly SceneFlattenVisit[];
  /** Present when a look lowered, including when it lowered to an empty list. */
  readonly lowered?: readonly SceneFlattenVisit[];
}

/** @internal Capture used to replay a single lowering in the hybrid line path. */
export interface CapturedSceneFlatten {
  readonly nodes: AuraSceneNode[];
  readonly spans: readonly SceneGroupSpan[];
  readonly visits: readonly SceneFlattenVisit[];
}

export function flattenSceneSnapshot(snapshot: AuraSceneSnapshot, options: SceneFlattenOptions = {}): AuraSceneSnapshot {
  return {
    ...snapshot,
    nodes: flattenSceneNodes(snapshot.nodes, {}, options)
  };
}

/**
 * A3D_QR_LOOKS (lane 13): a v1 `{ kind: "look" }` node carries no children —
 * its env/key light/fog/grade/bloom only existed as compile-handler
 * diagnostics, so a v1 look never reached pixels. Lane 13 registers the
 * lowering (its v0 child list); flatten keeps the look node (the C-36 handler
 * still sees it) and splices the lowered children right after it, so every
 * flattened consumer (compiler, legacy mount, frame source) renders them.
 * Registered from the prd13 barrel to keep sceneMath free of looks imports.
 */
export type { AuraLookLowering } from "./sceneMath.lookLowering.js";
const LOWERED_LOOK = Symbol.for("@aura3d/lowered-look");
/** Keep the diagnostic look node without expanding it again on a second flatten. */
export function markLookNodeLowered(node: AuraSceneNode): AuraSceneNode {
  return Object.assign({}, node, { [LOWERED_LOOK]: true });
}
export { setLookLowering } from "./sceneMath.lookLowering.js";
export function lowerLookNode(node: AuraSceneNode): readonly AuraSceneNode[] | undefined {
  return (node as { kind?: string }).kind === "look" && !(node as unknown as Record<symbol, unknown>)[LOWERED_LOOK] ? getLookLowering()?.(node) : undefined;
}

type MutableSceneGroupSpan = { -readonly [K in keyof SceneGroupSpan]: SceneGroupSpan[K] };

const inheritedDrawState = Symbol("aura.inheritedDrawState");
type DrawState = Pick<import("@aura3d/rendering").RenderItem, "bundleGroup" | "inheritedClipping">;

/** Store state on the flattened occurrence, never on a shared source node or material. */
export function inheritDrawState(node: AuraSceneNode, ancestors: SceneGroupSpan["ancestors"]): AuraSceneNode {
  if (!ancestors.some(group => group.clippingGroup || group.bundleGroup)) return node;
  const inheritedClipping = ancestors.flatMap(group => group.clippingGroup ? [group.clippingGroup] : []);
  let bundleGroup: DrawState["bundleGroup"];
  for (const group of ancestors) if (group.bundleGroup) bundleGroup = group.bundleGroup;
  return { ...node, [inheritedDrawState]: {
    ...(bundleGroup ? { bundleGroup } : {}),
    ...(inheritedClipping.length ? { inheritedClipping } : {})
  } } as AuraSceneNode;
}

export function drawStateOf(node: object): DrawState | undefined {
  return (node as { [inheritedDrawState]?: DrawState })[inheritedDrawState];
}

function flattenSceneNodesInternal(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec,
  captureVisits: boolean,
  captureSpans: boolean
): CapturedSceneFlatten {
  const flattened: AuraSceneNode[] = [];
  const spans: MutableSceneGroupSpan[] = [];

  const visit = (
    entries: readonly AuraSceneNode[],
    parent: AuraTransformSpec,
    ancestors: readonly SceneGroupSpan["group"][],
    authored: boolean
  ): readonly SceneFlattenVisit[] => {
    const visits: SceneFlattenVisit[] = [];
    for (const node of entries) {
      const lowered = lowerLookNode(node);
      if (lowered !== undefined) {
        flattened.push(markLookNodeLowered(node));
        // A look's generated nodes count toward authored ancestor ranges, but
        // generated groups are not themselves authored runtime roots.
        const children = visit(lowered, parent, ancestors, false);
        if (captureVisits) visits.push({ node, lowered: children });
        continue;
      }
      if (node.kind === "group") {
        const span: MutableSceneGroupSpan | undefined = authored && captureSpans
          ? { group: node, ancestors: [...ancestors], start: flattened.length, end: flattened.length }
          : undefined;
        // Reserve the slot before descending so completed spans retain pre-order.
        if (span) spans.push(span);
        const groupTransform = composeAuraTransform(parent, node);
        const children = visit(node.children, groupTransform, authored ? [...ancestors, node] : ancestors, authored);
        if (span) span.end = flattened.length;
        if (captureVisits) visits.push({ node, children });
        continue;
      }
      flattened.push(inheritDrawState(applyAuraParentTransform(node, parent), ancestors));
      if (captureVisits) visits.push({ node });
    }
    return visits;
  };

  const visits = visit(nodes, parentTransform, [], true);
  return { nodes: flattened, spans, visits };
}

/**
 * Capture each traversed occurrence for a second transform-only pass without
 * invoking a user-supplied look lowerer or walking mutated child lists again.
 * @internal
 */
export function captureFlattenSceneNodes(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec = {},
  captureSpans = false
): CapturedSceneFlatten {
  return flattenSceneNodesInternal(nodes, parentTransform, true, captureSpans);
}

export function flattenSceneNodes(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec = {},
  options: SceneFlattenOptions = {}
): AuraSceneNode[] {
  assertLegacyPivotHierarchySupported(nodes, parentTransform);
  const result = flattenSceneNodesInternal(nodes, parentTransform, false, options.onGroupSpan !== undefined);
  if (options.onGroupSpan) for (const span of result.spans) options.onGroupSpan(span);
  return result.nodes;
}

function applyAuraParentTransform<TNode extends AuraSceneNode>(node: TNode, parentTransform: AuraTransformSpec): TNode {
  if (!hasAuraTransform(parentTransform)) return node;
  if (node.kind === "effect" || node.kind === "environment" || node.kind === "interaction") return node;
  return {
    ...node,
    ...composeAuraTransform(parentTransform, node)
  };
}

function composeAuraTransform(parentTransform: AuraTransformSpec, childTransform: AuraTransformSpec): AuraTransformSpec {
  const composed: {
    position?: AuraVec3;
    rotation?: AuraVec3;
    scale?: number | AuraVec3;
    lookAt?: AuraVec3;
  } = {};
  if (parentTransform.position || childTransform.position) {
    const parent = parentTransform.position ?? [0, 0, 0] as const;
    const child = childTransform.position ?? [0, 0, 0] as const;
    composed.position = [parent[0] + child[0], parent[1] + child[1], parent[2] + child[2]];
  }
  if (parentTransform.rotation || childTransform.rotation) {
    const parent = parentTransform.rotation ?? [0, 0, 0] as const;
    const child = childTransform.rotation ?? [0, 0, 0] as const;
    composed.rotation = [parent[0] + child[0], parent[1] + child[1], parent[2] + child[2]];
  }
  if (parentTransform.scale || childTransform.scale) {
    const parent = scaleToVec3(parentTransform.scale);
    const child = scaleToVec3(childTransform.scale);
    composed.scale = [parent[0] * child[0], parent[1] * child[1], parent[2] * child[2]];
  }
  composed.lookAt = childTransform.lookAt ?? parentTransform.lookAt;
  return composed;
}

export function scaleToVec3(scale: number | AuraVec3 | undefined): AuraVec3 {
  if (typeof scale === "number") return [scale, scale, scale];
  return scale ?? [1, 1, 1];
}

function hasAuraTransform(transform: AuraTransformSpec): boolean {
  return Boolean(transform.position || transform.rotation || transform.scale || transform.lookAt);
}

export function normalizeSceneSnapshot(value: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  return value instanceof AuraSceneBuilder ? value.toJSON() : value;
}
