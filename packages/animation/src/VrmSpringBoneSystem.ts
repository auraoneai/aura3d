/**
 * VrmSpringBoneSystem — VRM 1.0 (`VRMC_springBone` + `VRMC_springBone_extended_collider`)
 * JSON parser and deterministic Verlet spring-bone chain simulator.
 *
 * Supports:
 * - Outside AND inside sphere, capsule, and plane colliders
 * - Ball-socket cone and hinge angular limits
 * - Per-joint stiffness, drag, gravity vector/power, hit radius, and world wind force coupling
 * - Deterministic fixed-substep Verlet integration (zero Math.random, zero Date.now)
 */

import type { Quat, Vec3 } from "./Keyframe.js";
import type { PoseBuffer } from "./pose/PoseBuffer.js";
import type { SkeletonBinding } from "./pose/SkeletonBinding.js";

export type VrmSpringColliderKind = "sphere" | "capsule" | "plane";

export interface VrmSpringCollider {
  readonly id?: string;
  readonly kind: VrmSpringColliderKind;
  /** Center (sphere), head endpoint (capsule), or point on plane (plane) in collider/world space. */
  readonly offset: Vec3;
  /** Capsule tail endpoint (required for capsule). */
  readonly tail?: Vec3;
  /** Radius in meters (>= 0; used by sphere & capsule). */
  readonly radius?: number;
  /** Plane normal (required for plane). */
  readonly normal?: Vec3;
  /**
   * When `false` (default), particles are pushed OUTSIDE the shape (or into positive plane half-space).
   * When `true`, particles are contained INSIDE the sphere/capsule (or negative plane half-space).
   */
  readonly inside?: boolean;
  /** Optional node index from VRM JSON for world-space attachment. */
  readonly nodeIndex?: number;
}

export interface VrmSpringConeLimit {
  readonly kind: "cone";
  /** Maximum angular deflection from rest axis in radians, within [0, PI]. */
  readonly maxAngleRad: number;
}

export interface VrmSpringHingeLimit {
  readonly kind: "hinge";
  /** Local hinge rotation axis (non-zero). */
  readonly axis: Vec3;
  /** Minimum signed hinge angle in radians. */
  readonly minAngleRad: number;
  /** Maximum signed hinge angle in radians (>= minAngleRad). */
  readonly maxAngleRad: number;
}

export type VrmSpringAngleLimit = VrmSpringConeLimit | VrmSpringHingeLimit;

export interface VrmSpringJointConfig {
  readonly name?: string;
  readonly nodeIndex?: number;
  /** Rest-pose world position of this joint. */
  readonly position: Vec3;
  /** Collision sphere radius around the bone tail in meters (>= 0, default 0.02). */
  readonly hitRadius?: number;
  /** Restoring stiffness toward animated rest pose (>= 0, default 1.0). */
  readonly stiffness?: number;
  /** Velocity drag factor in [0, 1] (default 0.4). Higher = heavier damping. */
  readonly dragForce?: number;
  /** Gravity magnitude multiplier (>= 0, default 1.0). */
  readonly gravityPower?: number;
  /** Unit gravity direction (default [0, -1, 0]). */
  readonly gravityDir?: Vec3;
  /** Optional cone or hinge angle limit relative to parent frame. */
  readonly angleLimit?: VrmSpringAngleLimit;
}

export interface VrmSpringChainConfig {
  readonly name: string;
  /** Root-to-tip joint sequence (length >= 2; index 0 is the kinematic root anchor). */
  readonly joints: readonly VrmSpringJointConfig[];
  /** Indices into the system's collider list (omitted => all colliders apply). */
  readonly colliderIndices?: readonly number[];
  /** Optional center node index (VRM 1.0 center-space inertia reference). */
  readonly centerNodeIndex?: number;
}

export type VrmWindField = Vec3 | ((time: number, position: Vec3) => Vec3);

export interface VrmSpringBoneSystemOptions {
  readonly chains: readonly VrmSpringChainConfig[];
  readonly colliders?: readonly VrmSpringCollider[];
  /** Global gravity acceleration override in m/s² (default [0, -9.81, 0]). */
  readonly gravity?: Vec3;
  /** World wind acceleration vector or time/position wind field callback (default [0, 0, 0]). */
  readonly wind?: VrmWindField;
  /** Substeps per `step(dt)` call (default 2, >= 1). */
  readonly substeps?: number;
  /** Constraint projection iterations per substep (default 3, >= 1). */
  readonly constraintIterations?: number;
}

export interface VrmSpringRootPose {
  readonly position: Vec3;
  readonly rotation?: Quat;
}

export interface VrmSpringChainState {
  readonly name: string;
  readonly positions: readonly Vec3[];
  readonly worldRotations: readonly Quat[];
  readonly localRotations: readonly Quat[];
  readonly colliderContacts: number;
  readonly angleLimitClamps: number;
}

export interface VrmSpringSystemSnapshot {
  readonly time: number;
  readonly totalContacts: number;
  readonly chains: readonly VrmSpringChainState[];
}

/* ------------------------------------------------------------------------- */
/* VRM 1.0 `VRMC_springBone` + `VRMC_springBone_extended_collider` JSON Spec */
/* ------------------------------------------------------------------------- */

export interface VrmcSpringBoneSphereJson {
  readonly offset?: Vec3;
  readonly radius?: number;
  readonly inside?: boolean;
}

export interface VrmcSpringBoneCapsuleJson {
  readonly offset?: Vec3;
  readonly tail?: Vec3;
  readonly radius?: number;
  readonly inside?: boolean;
}

export interface VrmcSpringBonePlaneJson {
  readonly offset?: Vec3;
  readonly normal?: Vec3;
  readonly inside?: boolean;
}

export interface VrmcSpringBoneShapeJson {
  readonly sphere?: VrmcSpringBoneSphereJson;
  readonly capsule?: VrmcSpringBoneCapsuleJson;
  readonly plane?: VrmcSpringBonePlaneJson;
  readonly sphereInside?: VrmcSpringBoneSphereJson;
  readonly capsuleInside?: VrmcSpringBoneCapsuleJson;
}

export interface VrmcSpringBoneColliderJson {
  readonly node: number;
  readonly shape: VrmcSpringBoneShapeJson;
  readonly extensions?: {
    readonly VRMC_springBone_extended_collider?: {
      readonly specVersion?: string;
      readonly shape?: VrmcSpringBoneShapeJson;
    };
  };
}

export interface VrmcSpringBoneColliderGroupJson {
  readonly name?: string;
  readonly colliders?: readonly number[];
}

export interface VrmcSpringBoneJointJson {
  readonly node: number;
  readonly hitRadius?: number;
  readonly stiffness?: number;
  readonly gravityPower?: number;
  readonly gravityDir?: Vec3;
  readonly dragForce?: number;
}

export interface VrmcSpringBoneSpringJson {
  readonly name?: string;
  readonly joints: readonly VrmcSpringBoneJointJson[];
  readonly colliderGroups?: readonly number[];
  readonly center?: number;
}

export interface VrmcSpringBoneExtensionJson {
  readonly specVersion?: string;
  readonly colliders?: readonly VrmcSpringBoneColliderJson[];
  readonly colliderGroups?: readonly VrmcSpringBoneColliderGroupJson[];
  readonly springs?: readonly VrmcSpringBoneSpringJson[];
}

export interface VrmGltfNodeTransform {
  readonly name?: string;
  readonly position: Vec3;
  readonly rotation?: Quat;
}

export interface VrmGltfDocumentJson {
  readonly nodes?: readonly {
    readonly name?: string;
    readonly translation?: Vec3;
    readonly rotation?: Quat;
  }[];
  readonly extensions?: {
    readonly VRMC_springBone?: VrmcSpringBoneExtensionJson;
  };
}

export interface ParsedVrmSpringBoneConfig {
  readonly specVersion: string;
  readonly chains: readonly VrmSpringChainConfig[];
  readonly colliders: readonly VrmSpringCollider[];
}

const EPS = 1e-9;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function assertFiniteVec3(label: string, v: Vec3): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite Vec3 tuple.`);
  }
}

function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vecSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vecScale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function vecDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vecCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function vecLen(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function vecNormalize(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = vecLen(a);
  return l <= EPS ? fallback : [a[0] / l, a[1] / l, a[2] / l];
}

function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l <= EPS ? [0, 0, 0, 1] : [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
}

function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const [qx, qy, qz, qw] = q;
  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const u = vecNormalize(axis);
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return quatNormalize([u[0] * s, u[1] * s, u[2] * s, Math.cos(half)]);
}

function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const d = clamp(vecDot(from, to), -1, 1);
  if (d > 1 - 1e-10) return [0, 0, 0, 1];
  if (d < -1 + 1e-10) {
    const ortho: Vec3 = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const axis = vecNormalize(vecCross(from, ortho));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = vecCross(from, to);
  const w = Math.sqrt((1 + d) * 0.5);
  const s = 0.5 / w;
  return quatNormalize([c[0] * s, c[1] * s, c[2] * s, w]);
}

function closestPointOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = vecSub(b, a);
  const abLenSq = vecDot(ab, ab);
  if (abLenSq <= EPS) return a;
  const t = clamp(vecDot(vecSub(p, a), ab) / abLenSq, 0, 1);
  return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
}

function validateAngleLimit(limit: VrmSpringAngleLimit): void {
  if (limit.kind === "cone") {
    if (!Number.isFinite(limit.maxAngleRad) || limit.maxAngleRad < 0 || limit.maxAngleRad > Math.PI) {
      throw new RangeError("VrmSpringConeLimit.maxAngleRad must be within [0, PI].");
    }
    return;
  }
  if (limit.kind === "hinge") {
    assertFiniteVec3("VrmSpringHingeLimit.axis", limit.axis);
    if (vecLen(limit.axis) <= 1e-7) {
      throw new RangeError("VrmSpringHingeLimit.axis must be non-zero.");
    }
    if (!Number.isFinite(limit.minAngleRad) || !Number.isFinite(limit.maxAngleRad) || limit.minAngleRad > limit.maxAngleRad) {
      throw new RangeError("VrmSpringHingeLimit requires finite minAngleRad <= maxAngleRad.");
    }
    return;
  }
  throw new RangeError(`Unknown VRM spring angle limit kind "${String((limit as { kind?: unknown }).kind)}".`);
}

function validateCollider(collider: VrmSpringCollider, index: number): VrmSpringCollider {
  if (collider.kind !== "sphere" && collider.kind !== "capsule" && collider.kind !== "plane") {
    throw new RangeError(`VrmSpringBoneSystem: collider[${index}] has unknown kind "${String(collider.kind)}".`);
  }
  assertFiniteVec3(`collider[${index}].offset`, collider.offset);
  if (collider.kind === "sphere") {
    const r = collider.radius ?? 0;
    if (!Number.isFinite(r) || r < 0) {
      throw new RangeError(`VrmSpringBoneSystem: sphere collider[${index}] radius must be finite and >= 0.`);
    }
    return {
      ...collider,
      offset: [collider.offset[0], collider.offset[1], collider.offset[2]],
      radius: r,
      inside: collider.inside === true
    };
  }
  if (collider.kind === "capsule") {
    const r = collider.radius ?? 0;
    if (!Number.isFinite(r) || r < 0) {
      throw new RangeError(`VrmSpringBoneSystem: capsule collider[${index}] radius must be finite and >= 0.`);
    }
    const tail = collider.tail ?? collider.offset;
    assertFiniteVec3(`collider[${index}].tail`, tail);
    return {
      ...collider,
      offset: [collider.offset[0], collider.offset[1], collider.offset[2]],
      tail: [tail[0], tail[1], tail[2]],
      radius: r,
      inside: collider.inside === true
    };
  }
  // Plane
  const normal = collider.normal ?? ([0, 1, 0] as Vec3);
  assertFiniteVec3(`collider[${index}].normal`, normal);
  if (vecLen(normal) <= 1e-7) {
    throw new RangeError(`VrmSpringBoneSystem: plane collider[${index}] normal must be non-zero.`);
  }
  return {
    ...collider,
    offset: [collider.offset[0], collider.offset[1], collider.offset[2]],
    normal: vecNormalize(normal),
    inside: collider.inside === true
  };
}

/**
 * Parse a VRM 1.0 `VRMC_springBone` extension object (or full glTF JSON document
 * containing `extensions.VRMC_springBone`) into a validated `ParsedVrmSpringBoneConfig`.
 * Supports both core shapes (`sphere`, `capsule`, `plane`) and `VRMC_springBone_extended_collider`
 * (`sphereInside`, `capsuleInside`, `inside: true`).
 */
export function parseVrmSpringBoneExtension(
  input: VrmcSpringBoneExtensionJson | VrmGltfDocumentJson,
  nodeTransforms?: Readonly<Record<number, VrmGltfNodeTransform>> | readonly VrmGltfNodeTransform[]
): ParsedVrmSpringBoneConfig {
  const isDoc = "extensions" in input && input.extensions?.VRMC_springBone !== undefined;
  const ext: VrmcSpringBoneExtensionJson = isDoc
    ? (input as VrmGltfDocumentJson).extensions!.VRMC_springBone!
    : (input as VrmcSpringBoneExtensionJson);

  if (!ext || typeof ext !== "object") {
    throw new RangeError("parseVrmSpringBoneExtension: missing VRMC_springBone payload.");
  }

  const docNodes = isDoc ? (input as VrmGltfDocumentJson).nodes : undefined;

  const lookupNode = (nodeIndex: number): VrmGltfNodeTransform => {
    if (!Number.isInteger(nodeIndex) || nodeIndex < 0) {
      throw new RangeError(`parseVrmSpringBoneExtension: invalid node index ${nodeIndex}.`);
    }
    if (Array.isArray(nodeTransforms) && nodeTransforms[nodeIndex]) {
      return nodeTransforms[nodeIndex]!;
    }
    if (nodeTransforms && !Array.isArray(nodeTransforms)) {
      const rec = (nodeTransforms as Readonly<Record<number, VrmGltfNodeTransform>>)[nodeIndex];
      if (rec) return rec;
    }
    const gltfNode = docNodes?.[nodeIndex];
    if (gltfNode) {
      return {
        name: gltfNode.name,
        position: gltfNode.translation ?? [0, 0, 0],
        rotation: gltfNode.rotation
      };
    }
    return { name: `node_${nodeIndex}`, position: [0, 0, 0], rotation: [0, 0, 0, 1] };
  };

  const toWorldPoint = (node: VrmGltfNodeTransform, localOffset: Vec3): Vec3 => {
    const rot = node.rotation ? quatNormalize(node.rotation) : ([0, 0, 0, 1] as Quat);
    return vecAdd(node.position, rotateVecByQuat(localOffset, rot));
  };

  const toWorldDir = (node: VrmGltfNodeTransform, localDir: Vec3): Vec3 => {
    const rot = node.rotation ? quatNormalize(node.rotation) : ([0, 0, 0, 1] as Quat);
    return vecNormalize(rotateVecByQuat(localDir, rot));
  };

  // Parse colliders (preferring extended collider shape when present).
  const colliders: VrmSpringCollider[] = (ext.colliders ?? []).map((colJson, idx) => {
    const node = lookupNode(colJson.node);
    const shape = colJson.extensions?.VRMC_springBone_extended_collider?.shape ?? colJson.shape;
    if (!shape || typeof shape !== "object") {
      throw new RangeError(`parseVrmSpringBoneExtension: collider[${idx}] is missing shape.`);
    }

    if (shape.sphereInside) {
      const s = shape.sphereInside;
      const r = s.radius ?? 0;
      if (!Number.isFinite(r) || r < 0) throw new RangeError(`collider[${idx}].sphereInside.radius must be >= 0.`);
      return validateCollider(
        {
          id: `vrm_collider_${idx}`,
          kind: "sphere",
          offset: toWorldPoint(node, s.offset ?? [0, 0, 0]),
          radius: r,
          inside: true,
          nodeIndex: colJson.node
        },
        idx
      );
    }

    if (shape.sphere) {
      const s = shape.sphere;
      const r = s.radius ?? 0;
      if (!Number.isFinite(r) || r < 0) throw new RangeError(`collider[${idx}].sphere.radius must be >= 0.`);
      return validateCollider(
        {
          id: `vrm_collider_${idx}`,
          kind: "sphere",
          offset: toWorldPoint(node, s.offset ?? [0, 0, 0]),
          radius: r,
          inside: s.inside === true,
          nodeIndex: colJson.node
        },
        idx
      );
    }

    if (shape.capsuleInside) {
      const c = shape.capsuleInside;
      const r = c.radius ?? 0;
      if (!Number.isFinite(r) || r < 0) throw new RangeError(`collider[${idx}].capsuleInside.radius must be >= 0.`);
      return validateCollider(
        {
          id: `vrm_collider_${idx}`,
          kind: "capsule",
          offset: toWorldPoint(node, c.offset ?? [0, 0, 0]),
          tail: toWorldPoint(node, c.tail ?? c.offset ?? [0, 0, 0]),
          radius: r,
          inside: true,
          nodeIndex: colJson.node
        },
        idx
      );
    }

    if (shape.capsule) {
      const c = shape.capsule;
      const r = c.radius ?? 0;
      if (!Number.isFinite(r) || r < 0) throw new RangeError(`collider[${idx}].capsule.radius must be >= 0.`);
      return validateCollider(
        {
          id: `vrm_collider_${idx}`,
          kind: "capsule",
          offset: toWorldPoint(node, c.offset ?? [0, 0, 0]),
          tail: toWorldPoint(node, c.tail ?? c.offset ?? [0, 0, 0]),
          radius: r,
          inside: c.inside === true,
          nodeIndex: colJson.node
        },
        idx
      );
    }

    if (shape.plane) {
      const p = shape.plane;
      return validateCollider(
        {
          id: `vrm_collider_${idx}`,
          kind: "plane",
          offset: toWorldPoint(node, p.offset ?? [0, 0, 0]),
          normal: toWorldDir(node, p.normal ?? [0, 1, 0]),
          inside: p.inside === true,
          nodeIndex: colJson.node
        },
        idx
      );
    }

    throw new RangeError(`parseVrmSpringBoneExtension: collider[${idx}] contains no supported shape.`);
  });

  const colliderGroups = ext.colliderGroups ?? [];

  // Parse spring chains.
  const chains: VrmSpringChainConfig[] = (ext.springs ?? []).map((spring, sIdx) => {
    if (!Array.isArray(spring.joints) || spring.joints.length < 2) {
      throw new RangeError(`parseVrmSpringBoneExtension: spring[${sIdx}] requires at least 2 joints.`);
    }
    const resolvedColliderIndices: number[] = [];
    for (const gIdx of spring.colliderGroups ?? []) {
      if (!Number.isInteger(gIdx) || gIdx < 0 || gIdx >= colliderGroups.length) {
        throw new RangeError(`parseVrmSpringBoneExtension: spring[${sIdx}] references out-of-range colliderGroup ${gIdx}.`);
      }
      for (const cIdx of colliderGroups[gIdx]!.colliders ?? []) {
        if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= colliders.length) {
          throw new RangeError(`parseVrmSpringBoneExtension: colliderGroup[${gIdx}] references out-of-range collider ${cIdx}.`);
        }
        if (!resolvedColliderIndices.includes(cIdx)) resolvedColliderIndices.push(cIdx);
      }
    }

    const joints: VrmSpringJointConfig[] = spring.joints.map((jJson, jIdx) => {
      const node = lookupNode(jJson.node);
      const hitRadius = jJson.hitRadius ?? 0.02;
      const stiffness = jJson.stiffness ?? 1.0;
      const dragForce = jJson.dragForce ?? 0.4;
      const gravityPower = jJson.gravityPower ?? 1.0;
      const gravityDir = jJson.gravityDir ?? ([0, -1, 0] as Vec3);
      if (!Number.isFinite(hitRadius) || hitRadius < 0) {
        throw new RangeError(`spring[${sIdx}].joints[${jIdx}].hitRadius must be >= 0.`);
      }
      if (!Number.isFinite(stiffness) || stiffness < 0) {
        throw new RangeError(`spring[${sIdx}].joints[${jIdx}].stiffness must be >= 0.`);
      }
      if (!Number.isFinite(dragForce) || dragForce < 0 || dragForce > 1) {
        throw new RangeError(`spring[${sIdx}].joints[${jIdx}].dragForce must be within [0, 1].`);
      }
      if (!Number.isFinite(gravityPower) || gravityPower < 0) {
        throw new RangeError(`spring[${sIdx}].joints[${jIdx}].gravityPower must be >= 0.`);
      }
      assertFiniteVec3(`spring[${sIdx}].joints[${jIdx}].gravityDir`, gravityDir);
      return {
        name: node.name ?? `joint_${jJson.node}`,
        nodeIndex: jJson.node,
        position: [node.position[0], node.position[1], node.position[2]],
        hitRadius,
        stiffness,
        dragForce,
        gravityPower,
        gravityDir: vecNormalize(gravityDir, [0, -1, 0])
      };
    });

    return {
      name: spring.name ?? `spring_${sIdx}`,
      joints,
      colliderIndices: spring.colliderGroups ? resolvedColliderIndices : undefined,
      centerNodeIndex: spring.center
    };
  });

  return {
    specVersion: ext.specVersion ?? "1.0",
    chains,
    colliders
  };
}

interface SimJoint {
  readonly name: string;
  readonly hitRadius: number;
  readonly stiffness: number;
  readonly dragForce: number;
  readonly gravityPower: number;
  readonly gravityDir: Vec3;
  readonly angleLimit?: VrmSpringAngleLimit;
  readonly restLength: number;
  readonly restDirLocal: Vec3;
  readonly restPos: Vec3;
  pos: Vec3;
  prevPos: Vec3;
  worldRot: Quat;
  localRot: Quat;
}

interface SimChain {
  readonly name: string;
  readonly joints: SimJoint[];
  readonly colliderIndices: readonly number[] | undefined;
  lastContacts: number;
  lastAngleClamps: number;
}

/**
 * Resolve a single particle position against a sphere, capsule, or plane collider
 * (supporting both outside push-out and inside containment).
 */
export function resolveVrmCollider(
  point: Vec3,
  hitRadius: number,
  collider: VrmSpringCollider
): { readonly position: Vec3; readonly contacted: boolean } {
  if (collider.kind === "sphere") {
    const r = collider.radius ?? 0;
    const d = vecSub(point, collider.offset);
    const dist = vecLen(d);
    if (collider.inside) {
      const maxDist = Math.max(0, r - hitRadius);
      if (dist <= maxDist) return { position: point, contacted: false };
      const n = dist > EPS ? vecScale(d, 1 / dist) : ([0, 1, 0] as Vec3);
      return { position: vecAdd(collider.offset, vecScale(n, maxDist)), contacted: true };
    }
    const minDist = r + hitRadius;
    if (dist >= minDist) return { position: point, contacted: false };
    const n = dist > EPS ? vecScale(d, 1 / dist) : ([0, 1, 0] as Vec3);
    return { position: vecAdd(collider.offset, vecScale(n, minDist)), contacted: true };
  }

  if (collider.kind === "capsule") {
    const r = collider.radius ?? 0;
    const tail = collider.tail ?? collider.offset;
    const closest = closestPointOnSegment(point, collider.offset, tail);
    const d = vecSub(point, closest);
    const dist = vecLen(d);
    if (collider.inside) {
      const maxDist = Math.max(0, r - hitRadius);
      if (dist <= maxDist) return { position: point, contacted: false };
      const n = dist > EPS ? vecScale(d, 1 / dist) : ([0, 1, 0] as Vec3);
      return { position: vecAdd(closest, vecScale(n, maxDist)), contacted: true };
    }
    const minDist = r + hitRadius;
    if (dist >= minDist) return { position: point, contacted: false };
    const n = dist > EPS ? vecScale(d, 1 / dist) : ([0, 1, 0] as Vec3);
    return { position: vecAdd(closest, vecScale(n, minDist)), contacted: true };
  }

  // Plane collider: keeps particle in positive half-space dot(p - offset, n) >= hitRadius
  // (or negative half-space when `inside: true`).
  const baseNormal = vecNormalize(collider.normal ?? [0, 1, 0]);
  const n = collider.inside ? vecScale(baseNormal, -1) : baseNormal;
  const signedDist = vecDot(vecSub(point, collider.offset), n);
  if (signedDist >= hitRadius) return { position: point, contacted: false };
  const push = hitRadius - signedDist;
  return { position: vecAdd(point, vecScale(n, push)), contacted: true };
}

function clampSegmentAngleLimit(
  dirWorld: Vec3,
  parentWorldRot: Quat,
  restDirLocal: Vec3,
  limit: VrmSpringAngleLimit
): { readonly dirWorld: Vec3; readonly clamped: boolean } {
  const localDir = vecNormalize(rotateVecByQuat(dirWorld, quatConjugate(parentWorldRot)), restDirLocal);

  if (limit.kind === "cone") {
    const angle = Math.acos(clamp(vecDot(restDirLocal, localDir), -1, 1));
    if (angle <= limit.maxAngleRad) return { dirWorld, clamped: false };
    if (limit.maxAngleRad <= EPS) {
      return { dirWorld: vecNormalize(rotateVecByQuat(restDirLocal, parentWorldRot)), clamped: true };
    }
    let axis = vecCross(restDirLocal, localDir);
    if (vecLen(axis) <= EPS) {
      const ortho: Vec3 = Math.abs(restDirLocal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      axis = vecCross(restDirLocal, ortho);
    }
    const clampedLocal = vecNormalize(rotateVecByQuat(restDirLocal, quatFromAxisAngle(axis, limit.maxAngleRad)));
    return { dirWorld: vecNormalize(rotateVecByQuat(clampedLocal, parentWorldRot)), clamped: true };
  }

  // Hinge limit around `limit.axis` in parent's local frame.
  const axis = vecNormalize(limit.axis);
  const restProj = vecSub(restDirLocal, vecScale(axis, vecDot(restDirLocal, axis)));
  const curProj = vecSub(localDir, vecScale(axis, vecDot(localDir, axis)));
  if (vecLen(restProj) <= EPS || vecLen(curProj) <= EPS) {
    return { dirWorld: vecNormalize(rotateVecByQuat(restDirLocal, parentWorldRot)), clamped: true };
  }
  const rU = vecNormalize(restProj);
  const cU = vecNormalize(curProj);
  const angle = Math.atan2(vecDot(vecCross(rU, cU), axis), clamp(vecDot(rU, cU), -1, 1));
  const clampedAngle = clamp(angle, limit.minAngleRad, limit.maxAngleRad);
  const clampedLocal = vecNormalize(rotateVecByQuat(restDirLocal, quatFromAxisAngle(axis, clampedAngle)));
  const diff = Math.acos(clamp(vecDot(localDir, clampedLocal), -1, 1));
  return {
    dirWorld: vecNormalize(rotateVecByQuat(clampedLocal, parentWorldRot)),
    clamped: diff > 1e-5
  };
}

/**
 * Deterministic VRM 1.0 Verlet spring-bone simulator with inside/outside sphere,
 * capsule, and plane colliders, cone/hinge angle limits, and wind coupling.
 */
export class VrmSpringBoneSystem {
  private readonly chains: SimChain[];
  private colliders: VrmSpringCollider[];
  private gravity: Vec3;
  private wind: VrmWindField;
  private readonly substeps: number;
  private readonly constraintIterations: number;
  private elapsedTime = 0;

  constructor(options: VrmSpringBoneSystemOptions) {
    if (!Array.isArray(options.chains) || options.chains.length === 0) {
      throw new RangeError("VrmSpringBoneSystem requires at least one spring chain.");
    }
    const substeps = options.substeps ?? 2;
    const constraintIterations = options.constraintIterations ?? 3;
    if (!Number.isInteger(substeps) || substeps <= 0) {
      throw new RangeError("VrmSpringBoneSystem: substeps must be a positive integer.");
    }
    if (!Number.isInteger(constraintIterations) || constraintIterations <= 0) {
      throw new RangeError("VrmSpringBoneSystem: constraintIterations must be a positive integer.");
    }
    this.substeps = substeps;
    this.constraintIterations = constraintIterations;

    const gravity = options.gravity ?? ([0, -9.81, 0] as Vec3);
    assertFiniteVec3("VrmSpringBoneSystem.gravity", gravity);
    this.gravity = [gravity[0], gravity[1], gravity[2]];

    this.wind = options.wind ?? ([0, 0, 0] as Vec3);
    if (typeof this.wind !== "function") {
      assertFiniteVec3("VrmSpringBoneSystem.wind", this.wind);
    }

    this.colliders = (options.colliders ?? []).map((c, idx) => validateCollider(c, idx));

    const seenNames = new Set<string>();
    this.chains = options.chains.map((chainCfg, cIdx) => {
      if (!chainCfg.name || typeof chainCfg.name !== "string") {
        throw new RangeError(`VrmSpringBoneSystem: chain[${cIdx}] requires a non-empty name.`);
      }
      if (seenNames.has(chainCfg.name)) {
        throw new RangeError(`VrmSpringBoneSystem: duplicate chain name "${chainCfg.name}".`);
      }
      seenNames.add(chainCfg.name);
      if (!Array.isArray(chainCfg.joints) || chainCfg.joints.length < 2) {
        throw new RangeError(`VrmSpringBoneSystem: chain "${chainCfg.name}" requires at least 2 joints.`);
      }

      if (chainCfg.colliderIndices !== undefined) {
        for (const ci of chainCfg.colliderIndices) {
          if (!Number.isInteger(ci) || ci < 0 || ci >= this.colliders.length) {
            throw new RangeError(`VrmSpringBoneSystem: chain "${chainCfg.name}" colliderIndex ${ci} out of range.`);
          }
        }
      }

      const simJoints: SimJoint[] = chainCfg.joints.map((jCfg: VrmSpringJointConfig, jIdx: number) => {
        assertFiniteVec3(`chain "${chainCfg.name}".joints[${jIdx}].position`, jCfg.position);
        const hitRadius = jCfg.hitRadius ?? 0.02;
        const stiffness = jCfg.stiffness ?? 1.0;
        const dragForce = jCfg.dragForce ?? 0.4;
        const gravityPower = jCfg.gravityPower ?? 1.0;
        const gravityDir = jCfg.gravityDir ?? vecNormalize(this.gravity, [0, -1, 0]);
        if (!Number.isFinite(hitRadius) || hitRadius < 0) {
          throw new RangeError(`chain "${chainCfg.name}".joints[${jIdx}].hitRadius must be >= 0.`);
        }
        if (!Number.isFinite(stiffness) || stiffness < 0) {
          throw new RangeError(`chain "${chainCfg.name}".joints[${jIdx}].stiffness must be >= 0.`);
        }
        if (!Number.isFinite(dragForce) || dragForce < 0 || dragForce > 1) {
          throw new RangeError(`chain "${chainCfg.name}".joints[${jIdx}].dragForce must be within [0, 1].`);
        }
        if (!Number.isFinite(gravityPower) || gravityPower < 0) {
          throw new RangeError(`chain "${chainCfg.name}".joints[${jIdx}].gravityPower must be >= 0.`);
        }
        assertFiniteVec3(`chain "${chainCfg.name}".joints[${jIdx}].gravityDir`, gravityDir);
        if (jCfg.angleLimit !== undefined) validateAngleLimit(jCfg.angleLimit);

        let restLength = 0;
        let restDirLocal: Vec3 = [0, -1, 0];
        if (jIdx > 0) {
          const prevPos = chainCfg.joints[jIdx - 1]!.position;
          const delta = vecSub(jCfg.position, prevPos);
          restLength = vecLen(delta);
          if (restLength <= 1e-6) {
            throw new RangeError(`chain "${chainCfg.name}".joints[${jIdx}] must have non-zero bone length from parent.`);
          }
          restDirLocal = vecScale(delta, 1 / restLength);
        }

        return {
          name: jCfg.name ?? `${chainCfg.name}_${jIdx}`,
          hitRadius,
          stiffness,
          dragForce,
          gravityPower,
          gravityDir: vecNormalize(gravityDir, [0, -1, 0]),
          angleLimit: jCfg.angleLimit,
          restLength,
          restDirLocal,
          restPos: [jCfg.position[0], jCfg.position[1], jCfg.position[2]],
          pos: [jCfg.position[0], jCfg.position[1], jCfg.position[2]],
          prevPos: [jCfg.position[0], jCfg.position[1], jCfg.position[2]],
          worldRot: [0, 0, 0, 1],
          localRot: [0, 0, 0, 1]
        };
      });

      return {
        name: chainCfg.name,
        joints: simJoints,
        colliderIndices: chainCfg.colliderIndices ? [...chainCfg.colliderIndices] : undefined,
        lastContacts: 0,
        lastAngleClamps: 0
      };
    });
  }

  /** Construct a `VrmSpringBoneSystem` directly from a VRM 1.0 `VRMC_springBone` JSON payload. */
  static fromVrmJson(
    input: VrmcSpringBoneExtensionJson | VrmGltfDocumentJson,
    nodeTransforms?: Readonly<Record<number, VrmGltfNodeTransform>> | readonly VrmGltfNodeTransform[],
    options?: Omit<VrmSpringBoneSystemOptions, "chains" | "colliders">
  ): VrmSpringBoneSystem {
    const parsed = parseVrmSpringBoneExtension(input, nodeTransforms);
    return new VrmSpringBoneSystem({
      ...options,
      chains: parsed.chains,
      colliders: parsed.colliders
    });
  }

  setWind(wind: VrmWindField): void {
    if (typeof wind !== "function") {
      assertFiniteVec3("VrmSpringBoneSystem.setWind", wind);
    }
    this.wind = wind;
  }

  setGravity(gravity: Vec3): void {
    assertFiniteVec3("VrmSpringBoneSystem.setGravity", gravity);
    this.gravity = [gravity[0], gravity[1], gravity[2]];
  }

  updateColliders(colliders: readonly VrmSpringCollider[]): void {
    this.colliders = colliders.map((c, idx) => validateCollider(c, idx));
  }

  /**
   * Advance all spring chains by `dt` seconds. Optionally supply per-chain kinematic
   * root transforms keyed by chain name.
   */
  step(dt: number, rootPoses?: Readonly<Record<string, VrmSpringRootPose>>): VrmSpringSystemSnapshot {
    if (!Number.isFinite(dt) || dt <= 0) {
      throw new RangeError("VrmSpringBoneSystem.step: dt must be finite and positive.");
    }
    const h = dt / this.substeps;
    const gravityMag = vecLen(this.gravity);

    for (let s = 0; s < this.substeps; s += 1) {
      this.elapsedTime += h;
      for (const chain of this.chains) {
        this.stepChainSubstep(chain, h, gravityMag, rootPoses?.[chain.name]);
      }
    }

    return this.getSnapshot();
  }

  private stepChainSubstep(
    chain: SimChain,
    h: number,
    gravityMag: number,
    rootPose: VrmSpringRootPose | undefined
  ): void {
    chain.lastContacts = 0;
    chain.lastAngleClamps = 0;

    const rootJoint = chain.joints[0]!;
    const rootPos = rootPose ? rootPose.position : rootJoint.restPos;
    const rootRot = rootPose?.rotation ? quatNormalize(rootPose.rotation) : ([0, 0, 0, 1] as Quat);
    rootJoint.prevPos = rootJoint.pos;
    rootJoint.pos = [rootPos[0], rootPos[1], rootPos[2]];
    rootJoint.worldRot = rootRot;
    rootJoint.localRot = rootRot;

    const activeColliderList: VrmSpringCollider[] = chain.colliderIndices
      ? chain.colliderIndices.map((idx) => this.colliders[idx]!)
      : this.colliders;

    for (let i = 1; i < chain.joints.length; i += 1) {
      const parent = chain.joints[i - 1]!;
      const joint = chain.joints[i]!;

      // Verlet velocity retention with framerate-independent drag scaling.
      const retention = Math.pow(Math.max(0, 1 - joint.dragForce), h * 60);
      const inertia = vecScale(vecSub(joint.pos, joint.prevPos), retention);

      // Animated rest target in parent's world frame.
      const restDirWorld = vecNormalize(rotateVecByQuat(joint.restDirLocal, parent.worldRot));
      const restTargetPos = vecAdd(parent.pos, vecScale(restDirWorld, joint.restLength));

      // Stiffness restoring displacement (unconditionally stable cap <= 0.85).
      const stiffnessGain = Math.min(0.85, joint.stiffness * 24 * h * h);
      const stiffnessDelta = vecScale(vecSub(restTargetPos, joint.pos), stiffnessGain);

      // Gravity + World Wind acceleration.
      const gravAccel = vecScale(joint.gravityDir, gravityMag * joint.gravityPower);
      const windAccel =
        typeof this.wind === "function" ? this.wind(this.elapsedTime, joint.pos) : this.wind;
      const extDelta = vecScale(vecAdd(gravAccel, windAccel), h * h);

      let nextPos = vecAdd(vecAdd(joint.pos, inertia), vecAdd(stiffnessDelta, extDelta));

      // Iterative PBD constraint projection: bone length -> angle limits -> colliders.
      for (let iter = 0; iter < this.constraintIterations; iter += 1) {
        // 1. Bone length constraint.
        let segDir = vecNormalize(vecSub(nextPos, parent.pos), restDirWorld);

        // 2. Cone / hinge angle limit relative to parent's world frame.
        if (joint.angleLimit !== undefined) {
          const limited = clampSegmentAngleLimit(segDir, parent.worldRot, joint.restDirLocal, joint.angleLimit);
          segDir = limited.dirWorld;
          if (limited.clamped && iter === this.constraintIterations - 1) {
            chain.lastAngleClamps += 1;
          }
        }
        nextPos = vecAdd(parent.pos, vecScale(segDir, joint.restLength));

        // 3. Collider resolution (inside & outside sphere, capsule, plane).
        let anyHit = false;
        for (const collider of activeColliderList) {
          const res = resolveVrmCollider(nextPos, joint.hitRadius, collider);
          if (res.contacted) {
            nextPos = res.position;
            anyHit = true;
          }
        }
        if (anyHit && iter === this.constraintIterations - 1) {
          chain.lastContacts += 1;
        }
      }

      // Final exact length projection only when not re-penetrating a collider, otherwise keep collider separation intact.
      const finalDir = vecNormalize(vecSub(nextPos, parent.pos), restDirWorld);
      const candidateLengthPos = vecAdd(parent.pos, vecScale(finalDir, joint.restLength));
      let lengthPosPenetrates = false;
      for (const collider of activeColliderList) {
        if (resolveVrmCollider(candidateLengthPos, joint.hitRadius, collider).contacted) {
          lengthPosPenetrates = true;
          break;
        }
      }
      if (!lengthPosPenetrates) {
        nextPos = candidateLengthPos;
      }

      joint.prevPos = joint.pos;
      joint.pos = nextPos;

      // Update world/local rotations so children inherit parent swing.
      const solvedDir = vecNormalize(vecSub(joint.pos, parent.pos), restDirWorld);
      const swingWorld = quatFromUnitVectors(restDirWorld, solvedDir);
      const aimedParentWorld = quatNormalize(quatMul(swingWorld, parent.worldRot));
      joint.worldRot = aimedParentWorld;
      joint.localRot = quatNormalize(quatMul(quatConjugate(parent.worldRot), aimedParentWorld));
    }
  }

  getSnapshot(): VrmSpringSystemSnapshot {
    let totalContacts = 0;
    const chains: VrmSpringChainState[] = this.chains.map((chain) => {
      totalContacts += chain.lastContacts;
      return {
        name: chain.name,
        positions: chain.joints.map((j) => [j.pos[0], j.pos[1], j.pos[2]] as Vec3),
        worldRotations: chain.joints.map((j) => [j.worldRot[0], j.worldRot[1], j.worldRot[2], j.worldRot[3]] as Quat),
        localRotations: chain.joints.map((j) => [j.localRot[0], j.localRot[1], j.localRot[2], j.localRot[3]] as Quat),
        colliderContacts: chain.lastContacts,
        angleLimitClamps: chain.lastAngleClamps
      };
    });
    return {
      time: this.elapsedTime,
      totalContacts,
      chains
    };
  }

  /** Write solved local spring rotations into an Aura3D `PoseBuffer` bound by bone name. */
  applyToPoseBuffer(pose: PoseBuffer, skeleton: SkeletonBinding): void {
    for (const chain of this.chains) {
      for (let i = 1; i < chain.joints.length; i += 1) {
        const joint = chain.joints[i]!;
        const slots = skeleton.jointIndicesByName.get(joint.name);
        if (!slots || slots.length === 0) continue;
        const base = slots[0]! * 4;
        pose.rotations[base] = joint.localRot[0];
        pose.rotations[base + 1] = joint.localRot[1];
        pose.rotations[base + 2] = joint.localRot[2];
        pose.rotations[base + 3] = joint.localRot[3];
      }
    }
  }

  reset(): void {
    this.elapsedTime = 0;
    for (const chain of this.chains) {
      chain.lastContacts = 0;
      chain.lastAngleClamps = 0;
      for (const joint of chain.joints) {
        joint.pos = [joint.restPos[0], joint.restPos[1], joint.restPos[2]];
        joint.prevPos = [joint.restPos[0], joint.restPos[1], joint.restPos[2]];
        joint.worldRot = [0, 0, 0, 1];
        joint.localRot = [0, 0, 0, 1];
      }
    }
  }
}

export function createVrmSpringBoneSystem(options: VrmSpringBoneSystemOptions): VrmSpringBoneSystem {
  return new VrmSpringBoneSystem(options);
}
