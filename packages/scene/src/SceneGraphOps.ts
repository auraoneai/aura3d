/**
 * Scene-graph queries and transform helpers behind the methods on
 * `SceneNode`: look-at, sub-tree lookup, traversals, world-space getters and
 * local/world conversion. Functions here read world matrices that are current
 * for the node they are given: each one refreshes the node's ancestor chain
 * first, so callers do not need a scene update before asking.
 */

import {
  composeMat4,
  decomposeMat4,
  invertMat4,
  multiplyMat4,
  normalizeVec3,
  transformPoint,
  type Mat4,
  type Quat,
  type Vec3
} from "./MathTypes.js";
import type { SceneNode } from "./SceneNode.js";

/** Refresh the world matrices of a node's ancestors and of the node itself (not of its descendants). */
export function refreshWorldMatrix(node: SceneNode): Mat4 {
  const chain: SceneNode[] = [];
  for (let current: SceneNode | null = node; current; current = current.parent) chain.push(current);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const current = chain[index]!;
    current.transform.updateWorld(current.parent?.transform.worldMatrix);
  }
  return node.transform.worldMatrix;
}

function finiteVec3(value: Readonly<Vec3>, label: string): void {
  if (!value || value.length < 3 || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || !Number.isFinite(value[2])) {
    throw new RangeError(`${label} must be three finite numbers.`);
  }
}

const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Readonly<Vec3>): number => Math.hypot(a[0], a[1], a[2]);

/** Unit quaternion of a rotation given by three orthonormal column vectors. */
function quatFromBasis(x: Readonly<Vec3>, y: Readonly<Vec3>, z: Readonly<Vec3>): Quat {
  const m00 = x[0], m10 = x[1], m20 = x[2];
  const m01 = y[0], m11 = y[1], m21 = y[2];
  const m02 = z[0], m12 = z[1], m22 = z[2];
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  }
  const norm = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm];
}

/**
 * World-space rotation that points an object at `eye` toward `target`.
 * `forward` is the local axis that should face the target: "-z" for cameras
 * and lights (they look down their negative Z), "+z" for everything else.
 * The local +Y axis stays as close to `up` as the direction allows; when the
 * direction is parallel to `up`, a stable perpendicular axis is used.
 */
export function lookRotation(eye: Readonly<Vec3>, target: Readonly<Vec3>, up: Readonly<Vec3>, forward: "+z" | "-z"): Quat | undefined {
  // z is the local +Z axis in world space.
  let z: Vec3 = forward === "+z"
    ? [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]
    : [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
  const distance = length(z);
  // Eye and target coincide: there is no direction to face, so the rotation is left alone.
  if (!(distance > 1e-12)) return undefined;
  z = [z[0] / distance, z[1] / distance, z[2] / distance];
  let x = cross(up, z);
  if (!(length(x) > 1e-8)) {
    // `up` is parallel to the view direction (or zero): pick the world axis least aligned with it.
    const fallback: Vec3 = Math.abs(z[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
    x = cross(fallback, z);
    if (!(length(x) > 1e-8)) x = cross([1, 0, 0], z);
  }
  x = normalizeVec3(x);
  const y = cross(z, x);
  return quatFromBasis(x, y, z);
}

const conjugate = (q: Readonly<Quat>): Quat => [-q[0], -q[1], -q[2], q[3]];
const multiplyQuat = (a: Readonly<Quat>, b: Readonly<Quat>): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];

/** Rotate `node` so its forward axis points at a world-space target. Returns false when the target is the node's own position. */
export function lookAtWorld(node: SceneNode, target: Readonly<Vec3>, up: Readonly<Vec3>, forward: "+z" | "-z"): boolean {
  finiteVec3(target, "lookAt target");
  finiteVec3(up, "lookAt up");
  const world = refreshWorldMatrix(node);
  const eye: Vec3 = [world[12], world[13], world[14]];
  const rotation = lookRotation(eye, target, up, forward);
  if (!rotation) return false;
  // The node stores a local rotation: remove the parent's world rotation.
  const parent = node.transform.inheritParentRotation ? node.parent : null;
  const local = parent ? multiplyQuat(conjugate(decomposeMat4(parent.transform.worldMatrix).rotation), rotation) : rotation;
  node.transform.setRotation(local[0], local[1], local[2], local[3]);
  return true;
}

export function worldPosition(node: SceneNode): Vec3 {
  const world = refreshWorldMatrix(node);
  return [world[12], world[13], world[14]];
}

export function worldQuaternion(node: SceneNode): Quat {
  return decomposeMat4(refreshWorldMatrix(node)).rotation;
}

export function worldScale(node: SceneNode): Vec3 {
  return decomposeMat4(refreshWorldMatrix(node)).scale;
}

/** Unit vector of the node's local +Z axis in world space. */
export function worldDirection(node: SceneNode): Vec3 {
  const world = refreshWorldMatrix(node);
  const axis: Vec3 = [world[8], world[9], world[10]];
  return length(axis) > 0 ? normalizeVec3(axis) : [0, 0, 1];
}

export function localToWorld(node: SceneNode, point: Readonly<Vec3>): Vec3 {
  finiteVec3(point, "localToWorld point");
  return transformPoint(refreshWorldMatrix(node), point);
}

export function worldToLocal(node: SceneNode, point: Readonly<Vec3>): Vec3 {
  finiteVec3(point, "worldToLocal point");
  return transformPoint(invertMat4(refreshWorldMatrix(node)), point);
}

/** Depth-first search of `root` and its descendants; the first node the predicate accepts. */
export function findNode(root: SceneNode, predicate: (node: SceneNode) => boolean): SceneNode | undefined {
  const stack: SceneNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (predicate(node)) return node;
    for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]!);
  }
  return undefined;
}

/** Every node in the sub-tree the predicate accepts, in depth-first order. */
export function findNodes(root: SceneNode, predicate: (node: SceneNode) => boolean): SceneNode[] {
  const found: SceneNode[] = [];
  const stack: SceneNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (predicate(node)) found.push(node);
    for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]!);
  }
  return found;
}

/** Read a named property of a node: own fields first, then `userData`. */
export function nodeProperty(node: SceneNode, name: string): unknown {
  const own = (node as unknown as Record<string, unknown>)[name];
  return own !== undefined ? own : node.userData[name];
}

/** Visit a node and its descendants, skipping every sub-tree whose root is not visible. */
export function traverseVisible(node: SceneNode, visitor: (node: SceneNode) => void): void {
  if (!node.visible) return;
  visitor(node);
  for (const child of [...node.children]) traverseVisible(child, visitor);
}

/** Visit the parent, then its parent, up to the root. The node itself is not visited. */
export function traverseAncestors(node: SceneNode, visitor: (node: SceneNode) => void): void {
  for (let current = node.parent; current; current = current.parent) visitor(current);
}

/** Rotate a node about one of its own axes by `angle` radians. */
export function rotateOnLocalAxis(node: SceneNode, axis: Readonly<Vec3>, angle: number): void {
  finiteVec3(axis, "rotation axis");
  if (!Number.isFinite(angle)) throw new RangeError("Rotation angle must be finite.");
  const magnitude = length(axis);
  if (!(magnitude > 0)) throw new RangeError("Rotation axis must not be zero.");
  const half = angle / 2;
  const s = Math.sin(half) / magnitude;
  const delta: Quat = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
  const next = multiplyQuat(node.transform.rotation, delta);
  node.transform.setRotation(next[0], next[1], next[2], next[3]);
}

/** Move a node along one of its own axes by `distance`. */
export function translateOnLocalAxis(node: SceneNode, axis: Readonly<Vec3>, distance: number): void {
  finiteVec3(axis, "translation axis");
  if (!Number.isFinite(distance)) throw new RangeError("Translation distance must be finite.");
  const magnitude = length(axis);
  if (!(magnitude > 0)) throw new RangeError("Translation axis must not be zero.");
  // Rotate the unit axis by the node's local rotation: v' = q v q*.
  const q = node.transform.rotation;
  const unit: Vec3 = [axis[0] / magnitude, axis[1] / magnitude, axis[2] / magnitude];
  const t: Vec3 = cross([q[0], q[1], q[2]], unit);
  const u: Vec3 = [t[0] * 2, t[1] * 2, t[2] * 2];
  const c = cross([q[0], q[1], q[2]], u);
  const rotated: Vec3 = [unit[0] + q[3] * u[0] + c[0], unit[1] + q[3] * u[1] + c[1], unit[2] + q[3] * u[2] + c[2]];
  const p = node.transform.position;
  node.transform.setPosition(p[0] + rotated[0] * distance, p[1] + rotated[1] * distance, p[2] + rotated[2] * distance);
}

/**
 * Copy `source`'s own state onto `target`: name, visibility, layers, render
 * order, culling flag, hooks, user data (deep copy), local transform and local
 * bounds. Children, the parent link and the id are not copied.
 */
export function copyNodeState(target: SceneNode, source: SceneNode): void {
  target.name = source.name;
  target.visible = source.visible;
  target.layerMask = source.layerMask;
  target.renderOrder = source.renderOrder;
  target.frustumCulled = source.frustumCulled;
  target.onBeforeRender = source.onBeforeRender;
  target.onAfterRender = source.onAfterRender;
  target.onBeforeShadow = source.onBeforeShadow;
  target.onAfterShadow = source.onAfterShadow;
  target.userData = structuredCloneSafe(source.userData) as Record<string, unknown>;
  const from = source.transform;
  target.transform.setInheritParentRotation(from.inheritParentRotation);
  target.transform.setPivot(from.pivot[0], from.pivot[1], from.pivot[2]);
  if (from.matrixAutoUpdate) {
    target.transform.setMatrixAutoUpdate(true);
    target.transform.setPosition(from.position[0], from.position[1], from.position[2]);
    target.transform.setRotation(from.rotation[0], from.rotation[1], from.rotation[2], from.rotation[3]);
    target.transform.setScale(from.scale[0], from.scale[1], from.scale[2]);
    target.transform.setLinearResidual(from.getLinearResidual());
  } else {
    target.transform.setLocalMatrix(from.localMatrix, { matrixAutoUpdate: false });
  }
  target.setLocalBounds(source.localBounds);
}

/** Deep copy of plain data; functions and class instances are kept by reference. */
function structuredCloneSafe(value: unknown, seen = new Map<object, unknown>()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const entry of value) copy.push(structuredCloneSafe(entry, seen));
    return copy;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const copy: Record<string, unknown> = Object.create(prototype) as Record<string, unknown>;
  seen.set(value, copy);
  for (const [key, entry] of Object.entries(value)) copy[key] = structuredCloneSafe(entry, seen);
  return copy;
}

/** Local matrix that places a node with world matrix `world` under a parent with world matrix `parentWorld`. */
export function localFromWorld(world: Readonly<Mat4>, parentWorld?: Readonly<Mat4>): Mat4 {
  return parentWorld ? multiplyMat4(invertMat4(parentWorld), world) : [...world] as Mat4;
}

/** Compose helper re-exported for callers that build a world matrix from parts. */
export function composeWorld(position: Readonly<Vec3>, rotation: Readonly<Quat>, scale: Readonly<Vec3>): Mat4 {
  return composeMat4(position, rotation, scale);
}

/**
 * A node and its sub-tree as plain JSON-safe data: identity, flags, local transform, user data and
 * children. Produced by `node.toJSON()`.
 *
 * @example
 * ```ts
 * import { Group, type SceneNodeJSON } from "@aura3d/engine/renderer";
 *
 * const json: SceneNodeJSON = new Group({ name: "rig" }).toJSON();
 * console.log(json.name, json.children.length); // "rig" 0
 * ```
 */
export interface SceneNodeJSON {
  readonly id: string;
  readonly name: string;
  /** Class name of the node, for example "Group", "Mesh" or "PerspectiveCamera". */
  readonly type: string;
  readonly visible: boolean;
  readonly layerMask: number;
  readonly renderOrder: number;
  readonly frustumCulled: boolean;
  readonly position: Vec3;
  /** Local rotation as a unit quaternion `[x, y, z, w]`. */
  readonly quaternion: Quat;
  readonly scale: Vec3;
  /** Local matrix, column-major: what position, quaternion and scale compose to (plus pivot and shear when set). */
  readonly matrix: Mat4;
  readonly inheritParentRotation?: boolean;
  /** Names of the geometry and material resources, when the node draws something. */
  readonly renderable?: { readonly geometry: string; readonly material: string; readonly castShadow: boolean; readonly receiveShadow: boolean };
  /** Plain data from `userData`; functions and class instances are left out. */
  readonly userData: Record<string, unknown>;
  readonly children: readonly SceneNodeJSON[];
}

/** Plain data only: numbers, strings, booleans, null, arrays and plain objects. Anything else is dropped. */
function jsonSafe(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((entry) => jsonSafe(entry, seen) ?? null);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const safe = jsonSafe(entry, seen);
      if (safe !== undefined) out[key] = safe;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function nodeToJSON(node: SceneNode): SceneNodeJSON {
  node.transform.updateWorld(node.parent?.transform.worldMatrix);
  const transform = node.transform;
  const renderable = node.renderable;
  return {
    id: node.id,
    name: node.name,
    type: node.constructor.name,
    visible: node.visible,
    layerMask: node.layerMask,
    renderOrder: node.renderOrder,
    frustumCulled: node.frustumCulled,
    position: [...transform.position] as Vec3,
    quaternion: [...transform.rotation] as Quat,
    scale: [...transform.scale] as Vec3,
    matrix: [...transform.localMatrix] as Mat4,
    ...(!transform.inheritParentRotation ? { inheritParentRotation: false } : {}),
    ...(renderable ? { renderable: { geometry: renderable.geometry, material: renderable.material, castShadow: renderable.castShadow, receiveShadow: renderable.receiveShadow } } : {}),
    userData: (jsonSafe(node.userData, new Set()) as Record<string, unknown> | undefined) ?? {},
    children: node.children.map((child) => nodeToJSON(child))
  };
}

