// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — leaf math & flattening live in
// `./sceneMathCore.ts`; extended helpers remain here so minimal startup bundles
// never carry unused quaternion/bounds/camera-matrix math.

import type { AuraColor, AuraSceneNode, AuraSceneSnapshot, AuraTransformSpec, AuraVec3, AuraRuntimeNodeRegistry } from "./nodes/types.js";
import type { GltfBounds } from "./nodes/types/runtime.js";
import { AuraSceneBuilder } from "./nodes/scene.js";
import { colorToClearColor } from "./colorUtils.js";
import { createCameraProjection } from "./RootRuntimeSupport.js";
import { lookAtMat4, multiplyMat4 } from "@aura3d/scene/math";
import { resolveCameraFrame } from "./compiler/camera.js";
import { resolveProductionCameraDepth, standardDepthCamera } from "./compiler/cameraDepth.js";
import {
  flattenSceneNodes,
  flattenSceneNodesInternal,
  type CapturedSceneFlatten,
  type SceneFlattenOptions
} from "./sceneMathCore.js";

export {
  createModelMatrix,
  resolveModelFitScale,
  isPositiveFinite,
  shouldNormalizeModelNode,
  animatedPosition,
  animatedRotation,
  isModelTransformAnimationClip,
  primitiveSize,
  multiply4,
  translation,
  identity4,
  scaling,
  rotationXYZ,
  markLookNodeLowered,
  setLookLowering,
  lowerLookNode,
  inheritDrawState,
  drawStateOf,
  flattenSceneNodes,
  scaleToVec3,
  type AuraLookLowering,
  type SceneGroupSpan,
  type SceneFlattenOptions,
  type SceneFlattenVisit,
  type CapturedSceneFlatten
} from "./sceneMathCore.js";

export function seededRange(index: number, salt: number, min: number, max: number): number {
  const value = Math.sin((index + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  const normalized = value - Math.floor(value);
  return min + (max - min) * normalized;
}

export function normalizeQuaternion(rotation: readonly number[]): [number, number, number, number] {
  const length = Math.hypot(rotation[0] ?? 0, rotation[1] ?? 0, rotation[2] ?? 0, rotation[3] ?? 1) || 1;
  return [(rotation[0] ?? 0) / length, (rotation[1] ?? 0) / length, (rotation[2] ?? 0) / length, (rotation[3] ?? 1) / length];
}

export function slerpQuaternion(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number
): [number, number, number, number] {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  if (dot > 0.9995) {
    return normalizeQuaternion([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta) || 1;
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return normalizeQuaternion([a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb]);
}

export function rotationQuaternion(rotation: readonly number[]): Float32Array {
  const length = Math.hypot(rotation[0] ?? 0, rotation[1] ?? 0, rotation[2] ?? 0, rotation[3] ?? 1) || 1;
  const x = (rotation[0] ?? 0) / length, y = (rotation[1] ?? 0) / length, z = (rotation[2] ?? 0) / length, w = (rotation[3] ?? 1) / length;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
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
    const x = positions[index]!, y = positions[index + 1]!, z = positions[index + 2]!;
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

export function colorToRgb(color: AuraColor): readonly [number, number, number] {
  const clear = colorToClearColor(color);
  return [clear[0], clear[1], clear[2]];
}

export function mixRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): readonly [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function scaleRgb(value: readonly [number, number, number], scale: number): readonly [number, number, number] {
  return clampRgb([value[0] * scale, value[1] * scale, value[2] * scale]);
}

export function clampRgb(value: readonly [number, number, number]): readonly [number, number, number] {
  return [clamp01(value[0]), clamp01(value[1]), clamp01(value[2])];
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function normalize3(value: AuraVec3): AuraVec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

export function rectBasisFromDirection(direction: AuraVec3, worldRotation?: Float32Array): { readonly right: AuraVec3; readonly up: AuraVec3 } {
  const [dx, dy, dz] = normalize3(direction);
  const hint: AuraVec3 = worldRotation ? [worldRotation[4]!, worldRotation[5]!, worldRotation[6]!] : [0, 1, 0];
  const projected: AuraVec3 = [hint[1] * dz - hint[2] * dy, hint[2] * dx - hint[0] * dz, hint[0] * dy - hint[1] * dx];
  const right = normalize3(worldRotation && Math.hypot(...projected) > 1e-6 ? projected : Math.abs(dy) > 0.999 ? [0, -dz, dy] : [dz, 0, -dx]);
  const up = normalize3([dy * right[2] - dz * right[1], dz * right[0] - dx * right[2], dx * right[1] - dy * right[0]]);
  return { right, up };
}

export function mix3(a: AuraVec3, b: AuraVec3, t: number): AuraVec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function flattenSceneSnapshot(snapshot: AuraSceneSnapshot, options: SceneFlattenOptions = {}): AuraSceneSnapshot {
  return { ...snapshot, nodes: flattenSceneNodes(snapshot.nodes, {}, options) };
}

export function captureFlattenSceneNodes(
  nodes: readonly AuraSceneNode[],
  parentTransform: AuraTransformSpec = {},
  captureSpans = false
): CapturedSceneFlatten {
  return flattenSceneNodesInternal(nodes, parentTransform, true, captureSpans);
}

/** The camera's view, projection and combined matrices (column-major) for one frame. */
export function createCameraMatrices(
  snapshot: AuraSceneSnapshot,
  aspect: number,
  time: number,
  runtimeNodes?: AuraRuntimeNodeRegistry,
  depth: "frame" | "standard" = "frame"
): { readonly view: Float32Array; readonly projection: Float32Array; readonly viewProjection: Float32Array } {
  const cameraSpec = snapshot.camera;
  const { target, eye } = resolveCameraFrame(snapshot, cameraSpec, time, runtimeNodes);
  const view = lookAtMat4([...eye], [...target], [...(cameraSpec.up ?? [0, 1, 0])]);
  const { projectionCamera } = resolveProductionCameraDepth(cameraSpec);
  const projection = createCameraProjection(depth === "frame" ? projectionCamera : standardDepthCamera(projectionCamera), aspect);
  return { view: new Float32Array(view), projection: new Float32Array(projection), viewProjection: new Float32Array(multiplyMat4(projection, view)) };
}

export function createViewProjection(snapshot: AuraSceneSnapshot, aspect: number, time: number, runtimeNodes?: AuraRuntimeNodeRegistry): Float32Array {
  return createCameraMatrices(snapshot, aspect, time, runtimeNodes, "standard").viewProjection;
}

export function normalizeSceneSnapshot(value: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  return value instanceof AuraSceneBuilder ? value.toJSON() : value;
}
